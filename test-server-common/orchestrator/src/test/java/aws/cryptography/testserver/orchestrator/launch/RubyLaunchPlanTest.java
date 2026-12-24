package aws.cryptography.testserver.orchestrator.launch;

import static org.junit.jupiter.api.Assertions.assertEquals;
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
 * Unit tests for {@link RubyLaunchPlan}: the pure command construction (the
 * Bundler install against the resolved library, and {@code bundle exec ruby
 * app.rb} with {@code PORT}), and the launch flow with a stand-in
 * {@code bundle} script, all without Ruby installed (the end-to-end launch is
 * exercised by the orchestrated run).
 */
class RubyLaunchPlanTest {

    private static final String COMMIT = "0123456789abcdef0123456789abcdef01234567";

    // ------------------------------------------------------------------
    // Pure command construction.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("the server installs with bundle install")
    void installCommand() {
        assertEquals(List.of("bundle", "install"), RubyLaunchPlan.installCommand("bundle"));
    }

    @Test
    @DisplayName("the install names the library directory in TEST_SERVER_LIBRARY_DIR, which the Gemfile reads")
    void installEnvironment() {
        assertEquals(Map.of("TEST_SERVER_LIBRARY_DIR", "/scratch/clones/aws-sdk-ruby"),
            RubyLaunchPlan.installEnvironment(Path.of("/scratch/clones/aws-sdk-ruby")));
    }

    @Test
    @DisplayName("the server runs as bundle exec ruby app.rb")
    void serverCommand() {
        assertEquals(List.of("bundle", "exec", "ruby", "app.rb"), RubyLaunchPlan.serverCommand("bundle"));
    }

    @Test
    @DisplayName("the server gets the library directory again, and its port in PORT")
    void serverEnvironment() {
        assertEquals(Map.of("TEST_SERVER_LIBRARY_DIR", "/scratch/clones/aws-sdk-ruby", "PORT", "8092"),
            RubyLaunchPlan.serverEnvironment(Path.of("/scratch/clones/aws-sdk-ruby"), 8092));
    }

    // ------------------------------------------------------------------
    // RESOLVE failures: missing materialized sources abort before Bundler runs.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a run with no materialized ruby library is a RESOLVE failure naming the language")
    void missingLibraryIsResolveFailure(@TempDir Path tempDir) throws Exception {
        String bundle = stubBundle(tempDir, 0);
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), bundle).launch(rubyEntry(freePort()),
                new MaterializedSources(List.of(server(tempDir.resolve("server"))))));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertEquals("ruby", ex.language());
        assertTrue(ex.getMessage().contains("library:ruby"), ex.getMessage());
    }

    @Test
    @DisplayName("a run with no materialized ruby server is a RESOLVE failure naming the language")
    void missingServerIsResolveFailure(@TempDir Path tempDir) throws Exception {
        String bundle = stubBundle(tempDir, 0);
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), bundle).launch(rubyEntry(freePort()),
                new MaterializedSources(List.of(library(tempDir.resolve("aws-sdk-ruby"))))));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertTrue(ex.getMessage().contains("server:ruby"), ex.getMessage());
    }

    // ------------------------------------------------------------------
    // The launch flow, with a stand-in bundle script.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a failing install is a BUILD failure carrying Bundler's output, run with the library path set")
    void failingInstallIsBuildFailure(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-ruby"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        String bundle = stubBundle(tempDir, 2);

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), bundle).launch(rubyEntry(freePort()),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir)))));
        assertEquals(ServerLaunchException.Category.BUILD, ex.category());
        assertTrue(ex.getMessage().contains("exit code 2"), ex.getMessage());
        assertTrue(ex.getMessage().contains("bundle install lib=" + libraryDir.toAbsolutePath().normalize()
            + " cwd=" + serverDir.toRealPath()), "Bundler installs in the server directory with the library path: "
            + ex.getMessage());
    }

    @Test
    @DisplayName("after the install, the server starts from the server directory with PORT and the library path")
    void serverStartsAfterTheInstall(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-ruby"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        String bundle = stubBundle(tempDir, 0);
        Path work = tempDir.resolve("work");
        int port = freePort();

        // The stand-in server exits at once, so the launch fails after it starts.
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(work, bundle).launch(rubyEntry(port),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir)))));
        assertEquals(ServerLaunchException.Category.BUILD, ex.category());
        assertTrue(ex.getMessage().contains("exited with code 3"), ex.getMessage());
        String log = Files.readString(work.resolve("ruby-server.log"));
        assertTrue(log.contains("bundle exec ruby app.rb lib=" + libraryDir.toAbsolutePath().normalize()
            + " cwd=" + serverDir.toRealPath() + " port=" + port), log);
    }

    // ------------------------------------------------------------------
    // Fixtures.
    // ------------------------------------------------------------------

    private static RubyLaunchPlan plan(Path work, String bundle) {
        return new RubyLaunchPlan(work, bundle, new SubprocessLauncher(Duration.ofSeconds(5)));
    }

    private static ConfigurationEntry rubyEntry(int port) {
        return new ConfigurationEntry("ruby", 3, port, null, null, null, null);
    }

    /** The aws-sdk-ruby library, cloned at {@code directory}. */
    private static MaterializedSources.Success library(Path directory) {
        return new MaterializedSources.Success(ComponentId.library("ruby"),
            new SourcePlan.Clone("https://github.com/aws/aws-sdk-ruby", "version-3", "."),
            ResolutionReason.CONFIGURATION_ENTRY, directory, COMMIT, "version-3", null);
    }

    /** The server, from a clean working tree at {@code directory}. */
    private static MaterializedSources.Success server(Path directory) {
        return new MaterializedSources.Success(ComponentId.server("ruby"),
            new SourcePlan.WorkingTree(directory, "."), ResolutionReason.CONFIGURATION_ENTRY,
            directory, COMMIT, "main", false);
    }

    /**
     * A stand-in {@code bundle} that prints its arguments, the library path,
     * its directory, and {@code PORT}. {@code install} exits with
     * {@code installExit}; anything else (the server) exits 3 at once, so no
     * test ever starts a real server.
     */
    private static String stubBundle(Path tempDir, int installExit) throws Exception {
        Path path = tempDir.resolve("bundle");
        Files.writeString(path, "#!/bin/sh\n"
            + "echo \"bundle $* lib=$TEST_SERVER_LIBRARY_DIR cwd=$(pwd -P) port=$PORT\"\n"
            + "if [ \"$1\" = install ]; then exit " + installExit + "; fi\n"
            + "exit 3\n");
        Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rwxr-xr-x"));
        return path.toString();
    }

    private static int freePort() throws Exception {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            return socket.getLocalPort();
        }
    }
}
