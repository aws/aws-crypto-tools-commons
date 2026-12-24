package aws.cryptography.testserver.orchestrator.launch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.orchestrator.config.ConfigurationEntry;
import aws.cryptography.testserver.orchestrator.source.ComponentId;
import aws.cryptography.testserver.orchestrator.source.MaterializedSources;
import aws.cryptography.testserver.orchestrator.source.ResolutionReason;
import aws.cryptography.testserver.orchestrator.source.SourcePlan;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Unit tests for {@link PhpLaunchPlan}: the pure command construction (the
 * Composer install against the resolved library, and PHP's built-in web server
 * on loopback), the install stamp, and the launch flow with stand-in
 * {@code composer} and {@code php} scripts, all without PHP installed (the
 * end-to-end launch is exercised by the orchestrated run).
 */
class PhpLaunchPlanTest {

    private static final String COMMIT = "0123456789abcdef0123456789abcdef01234567";

    // ------------------------------------------------------------------
    // Pure command construction.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("the server installs with composer update, since it commits no composer.lock")
    void installCommand() {
        assertEquals(List.of("composer", "update", "--no-interaction", "--no-progress"),
            PhpLaunchPlan.installCommand("composer"));
    }

    @Test
    @DisplayName("the install names the library directory in TEST_SERVER_LIBRARY_DIR, which composer.json reads")
    void installEnvironment() {
        assertEquals(Map.of("TEST_SERVER_LIBRARY_DIR", "/scratch/clones/aws-sdk-php"),
            PhpLaunchPlan.installEnvironment(Path.of("/scratch/clones/aws-sdk-php")));
    }

    @Test
    @DisplayName("the server runs on PHP's built-in web server on loopback only, with warnings kept out of responses")
    void serverCommand() {
        assertEquals(List.of("php", "-d", "display_errors=0", "-S", "127.0.0.1:8093", "src/index.php"),
            PhpLaunchPlan.serverCommand("php", 8093));
    }

    @Test
    @DisplayName("the install stamp changes with the library path and with either commit")
    void stampInputs() {
        Path library = Path.of("/scratch/clones/aws-sdk-php");
        String stamp = PhpLaunchPlan.stampInputs(library, COMMIT, COMMIT);
        assertNotEquals(stamp, PhpLaunchPlan.stampInputs(Path.of("/elsewhere/aws-sdk-php"), COMMIT, COMMIT));
        assertNotEquals(stamp, PhpLaunchPlan.stampInputs(library, "f".repeat(40), COMMIT));
        assertNotEquals(stamp, PhpLaunchPlan.stampInputs(library, COMMIT, "f".repeat(40)));
    }

    // ------------------------------------------------------------------
    // RESOLVE failures: missing materialized sources abort before Composer runs.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a run with no materialized php library is a RESOLVE failure naming the language")
    void missingLibraryIsResolveFailure(@TempDir Path tempDir) throws Exception {
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir, "composer", stubPhp(tempDir)).launch(phpEntry(freePort()),
                new MaterializedSources(List.of(server(tempDir.resolve("server"), false)))));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertEquals("php", ex.language());
        assertTrue(ex.getMessage().contains("library:php"), ex.getMessage());
    }

    @Test
    @DisplayName("a run with no materialized php server is a RESOLVE failure naming the language")
    void missingServerIsResolveFailure(@TempDir Path tempDir) throws Exception {
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir, "composer", stubPhp(tempDir)).launch(phpEntry(freePort()),
                new MaterializedSources(List.of(library(tempDir.resolve("aws-sdk-php"))))));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertTrue(ex.getMessage().contains("server:php"), ex.getMessage());
    }

    // ------------------------------------------------------------------
    // The launch flow, with stand-in composer and php scripts.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a failing install is a BUILD failure carrying Composer's output, run with the library path set")
    void failingInstallIsBuildFailure(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-php"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Path composer = script(tempDir.resolve("composer"),
            "echo \"library=$TEST_SERVER_LIBRARY_DIR cwd=$(pwd -P)\"; exit 2");

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), composer.toString(), stubPhp(tempDir)).launch(phpEntry(freePort()),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, false)))));
        assertEquals(ServerLaunchException.Category.BUILD, ex.category());
        assertTrue(ex.getMessage().contains("exit code 2"), ex.getMessage());
        assertTrue(ex.getMessage().contains("library=" + libraryDir.toAbsolutePath().normalize()),
            "Composer sees the library path: " + ex.getMessage());
        assertTrue(ex.getMessage().contains("cwd=" + serverDir.toRealPath()),
            "Composer runs in the server directory: " + ex.getMessage());
        assertFalse(Files.exists(serverDir.resolve(".s3ec-build-stamp")), "a failed install writes no stamp");
    }

    @Test
    @DisplayName("a current install stamp skips Composer, and the server starts from the server directory")
    void currentStampSkipsTheInstall(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-php"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Files.createDirectories(serverDir.resolve("vendor"));
        Files.writeString(serverDir.resolve(PhpLaunchPlan.AUTOLOADER), "<?php");
        new BuildStamp(serverDir, "s3ec").write("php",
            PhpLaunchPlan.stampInputs(libraryDir.toAbsolutePath().normalize(), COMMIT, COMMIT), false);
        Path composer = script(tempDir.resolve("composer"), "echo composer-ran; exit 2");
        String php = stubPhp(tempDir);
        Path work = tempDir.resolve("work");
        int port = freePort();

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(work, composer.toString(), php).launch(phpEntry(port),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, false)))));
        assertEquals(ServerLaunchException.Category.BUILD, ex.category());
        assertTrue(ex.getMessage().contains("exited with code 3"), ex.getMessage());
        String log = Files.readString(work.resolve("php-server.log"));
        assertFalse(log.contains("composer-ran"), log);
        assertTrue(log.contains("php -d display_errors=0 -S 127.0.0.1:" + port + " src/index.php"
            + " cwd=" + serverDir.toRealPath()), log);
    }

    @Test
    @DisplayName("a dirty server working tree always runs the install")
    void dirtyServerRunsTheInstall(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-php"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Files.createDirectories(serverDir.resolve("vendor"));
        Files.writeString(serverDir.resolve(PhpLaunchPlan.AUTOLOADER), "<?php");
        new BuildStamp(serverDir, "s3ec").write("php",
            PhpLaunchPlan.stampInputs(libraryDir.toAbsolutePath().normalize(), COMMIT, COMMIT), false);
        Path composer = script(tempDir.resolve("composer"), "echo composer-ran; exit 2");

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), composer.toString(), stubPhp(tempDir)).launch(phpEntry(freePort()),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, true)))));
        assertTrue(ex.getMessage().contains("composer-ran"), ex.getMessage());
    }

    // ------------------------------------------------------------------
    // Fixtures.
    // ------------------------------------------------------------------

    private static PhpLaunchPlan plan(Path work, String composer, String php) {
        return new PhpLaunchPlan(work, "s3ec", composer, php, new SubprocessLauncher(Duration.ofSeconds(5)));
    }

    private static ConfigurationEntry phpEntry(int port) {
        return new ConfigurationEntry("php", 3, port, null, null, null, null);
    }

    /** The aws-sdk-php library, cloned at {@code directory}. */
    private static MaterializedSources.Success library(Path directory) {
        return new MaterializedSources.Success(ComponentId.library("php"),
            new SourcePlan.Clone("https://github.com/aws/aws-sdk-php", "master", "."),
            ResolutionReason.CONFIGURATION_ENTRY, directory, COMMIT, "master", null);
    }

    /** The server, from a working tree at {@code directory}. */
    private static MaterializedSources.Success server(Path directory, boolean dirty) {
        return new MaterializedSources.Success(ComponentId.server("php"),
            new SourcePlan.WorkingTree(directory, "."), ResolutionReason.CONFIGURATION_ENTRY,
            directory, COMMIT, "main", dirty);
    }

    /**
     * A stand-in {@code php} that prints its arguments and directory and exits at
     * once, so no test ever starts a real server: a launch that reaches it fails
     * after the server starts.
     */
    private static String stubPhp(Path tempDir) throws Exception {
        return script(tempDir.resolve("php"), "echo \"php $* cwd=$(pwd -P)\"; exit 3").toString();
    }

    /** An executable {@code /bin/sh} script at {@code path} running {@code body}. */
    private static Path script(Path path, String body) throws Exception {
        Files.writeString(path, "#!/bin/sh\n" + body + "\n");
        Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rwxr-xr-x"));
        return path;
    }

    private static int freePort() throws Exception {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            return socket.getLocalPort();
        }
    }
}
