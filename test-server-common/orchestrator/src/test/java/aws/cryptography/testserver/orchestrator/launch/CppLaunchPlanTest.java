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
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Unit tests for {@link CppLaunchPlan}: the pure command construction (the
 * submodule update, the CMake configure and build against the resolved
 * library, and the server binary with its port), the build stamp, and the
 * launch flow with stand-in {@code git} and {@code cmake} scripts, all without
 * a C++ toolchain (the end-to-end launch is exercised by the orchestrated run).
 */
class CppLaunchPlanTest {

    private static final String COMMIT = "0123456789abcdef0123456789abcdef01234567";
    private static final Path SERVER = Path.of("/scratch/commons/s3ec/test-server/servers/cpp-v3-server");
    private static final Path LIBRARY = Path.of("/scratch/clones/aws-sdk-cpp");

    // ------------------------------------------------------------------
    // Pure command construction.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("the library's submodules update recursively and shallowly")
    void submoduleCommand() {
        assertEquals(List.of("git", "submodule", "update", "--init", "--recursive", "--depth", "1", "--jobs", "8"),
            CppLaunchPlan.submoduleCommand("git"));
    }

    @Test
    @DisplayName("configure builds the server directory into <server>/build, with the library in TEST_SERVER_LIBRARY_DIR")
    void configureCommand() {
        assertEquals(List.of("cmake", "-S", SERVER.toString(), "-B", SERVER.resolve("build").toString(),
                "-DTEST_SERVER_LIBRARY_DIR=" + LIBRARY),
            CppLaunchPlan.configureCommand("cmake", SERVER, LIBRARY));
    }

    @Test
    @DisplayName("the build makes only the server target, in parallel")
    void buildCommand() {
        assertEquals(List.of("cmake", "--build", SERVER.resolve("build").toString(),
                "--target", "s3ec-server", "--parallel", "6"),
            CppLaunchPlan.buildCommand("cmake", SERVER, "s3ec-server", 6));
    }

    @Test
    @DisplayName("the server runs as <server>/build/<product>-server <port>")
    void serverCommand() {
        assertEquals(List.of(SERVER.resolve("build/s3ec-server").toString(), "8091"),
            CppLaunchPlan.serverCommand(SERVER, "s3ec-server", 8091));
    }

    @Test
    @DisplayName("the build stamp changes with the library path and with either commit")
    void stampInputs() {
        String stamp = CppLaunchPlan.stampInputs(LIBRARY, COMMIT, COMMIT);
        assertNotEquals(stamp, CppLaunchPlan.stampInputs(Path.of("/elsewhere/aws-sdk-cpp"), COMMIT, COMMIT));
        assertNotEquals(stamp, CppLaunchPlan.stampInputs(LIBRARY, "f".repeat(40), COMMIT));
        assertNotEquals(stamp, CppLaunchPlan.stampInputs(LIBRARY, COMMIT, "f".repeat(40)));
    }

    // ------------------------------------------------------------------
    // RESOLVE failures: missing materialized sources abort before any build step.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a run with no materialized cpp library is a RESOLVE failure naming the language")
    void missingLibraryIsResolveFailure(@TempDir Path tempDir) throws Exception {
        Tools tools = Tools.create(tempDir, 0);
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), tools).launch(cppEntry(freePort()),
                new MaterializedSources(List.of(server(tempDir.resolve("server"), false)))));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertEquals("cpp", ex.language());
        assertTrue(ex.getMessage().contains("library:cpp"), ex.getMessage());
        assertFalse(Files.exists(tools.calls), "no build step runs");
    }

    @Test
    @DisplayName("a run with no materialized cpp server is a RESOLVE failure naming the language")
    void missingServerIsResolveFailure(@TempDir Path tempDir) throws Exception {
        Tools tools = Tools.create(tempDir, 0);
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), tools).launch(cppEntry(freePort()),
                new MaterializedSources(List.of(library(tempDir.resolve("aws-sdk-cpp"))))));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertTrue(ex.getMessage().contains("server:cpp"), ex.getMessage());
    }

    // ------------------------------------------------------------------
    // The launch flow, with stand-in git and cmake scripts.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a failing configure is a BUILD failure carrying CMake's output, after the submodule update")
    void failingConfigureIsBuildFailure(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-cpp"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Tools tools = Tools.create(tempDir, 2);

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), tools).launch(cppEntry(freePort()),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, false)))));
        assertEquals(ServerLaunchException.Category.BUILD, ex.category());
        assertTrue(ex.getMessage().contains("exit code 2"), ex.getMessage());
        assertTrue(ex.getMessage().contains("cmake -S " + serverDir.toAbsolutePath().normalize()), ex.getMessage());
        List<String> calls = Files.readAllLines(tools.calls);
        assertEquals("git submodule update --init --recursive --depth 1 --jobs 8 cwd=" + libraryDir.toRealPath(),
            calls.get(0), "the submodules update in the library's repository root first");
        assertTrue(calls.get(1).contains("-DTEST_SERVER_LIBRARY_DIR=" + libraryDir.toAbsolutePath().normalize()), calls.get(1));
        assertEquals(2, calls.size(), "nothing is built after a failed configure: " + calls);
        assertFalse(Files.exists(serverDir.resolve(".s3ec-build-stamp")), "a failed build writes no stamp");
    }

    @Test
    @DisplayName("after the build, the server starts from the server directory with its port, and the stamp is written")
    void serverStartsAfterTheBuild(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-cpp"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Tools tools = Tools.create(tempDir, 0);
        Path work = tempDir.resolve("work");
        int port = freePort();

        // The stand-in server exits at once, so the launch fails after it starts.
        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(work, tools).launch(cppEntry(port),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, false)))));
        assertEquals(ServerLaunchException.Category.BUILD, ex.category());
        assertTrue(ex.getMessage().contains("exited with code 3"), ex.getMessage());
        List<String> calls = Files.readAllLines(tools.calls);
        assertEquals(3, calls.size(), calls.toString());
        assertTrue(calls.get(2).startsWith("cmake --build " + serverDir.toAbsolutePath().normalize().resolve("build")
            + " --target s3ec-server --parallel 6"), calls.get(2));
        String log = Files.readString(work.resolve("cpp-server.log"));
        assertTrue(log.contains("server " + port + " cwd=" + serverDir.toRealPath()), log);
        assertTrue(Files.isRegularFile(serverDir.resolve(".s3ec-build-stamp")), "the build is stamped");
    }

    @Test
    @DisplayName("a current build stamp skips the submodule, configure, and build steps")
    void currentStampSkipsTheBuild(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-cpp"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Tools tools = Tools.create(tempDir, 2);
        tools.installServer(serverDir);
        new BuildStamp(serverDir.toAbsolutePath().normalize(), "s3ec").write("cpp",
            CppLaunchPlan.stampInputs(libraryDir.toAbsolutePath().normalize(), COMMIT, COMMIT), false);
        Path work = tempDir.resolve("work");
        int port = freePort();

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(work, tools).launch(cppEntry(port),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, false)))));
        assertTrue(ex.getMessage().contains("exited with code 3"), "the server started: " + ex.getMessage());
        assertFalse(Files.exists(tools.calls), "neither git nor cmake ran");
        assertTrue(Files.readString(work.resolve("cpp-server.log")).contains("server " + port), "the stamped binary ran");
    }

    @Test
    @DisplayName("a dirty server working tree always builds")
    void dirtyServerBuilds(@TempDir Path tempDir) throws Exception {
        Path libraryDir = Files.createDirectories(tempDir.resolve("aws-sdk-cpp"));
        Path serverDir = Files.createDirectories(tempDir.resolve("server"));
        Tools tools = Tools.create(tempDir, 2);
        tools.installServer(serverDir);
        new BuildStamp(serverDir.toAbsolutePath().normalize(), "s3ec").write("cpp",
            CppLaunchPlan.stampInputs(libraryDir.toAbsolutePath().normalize(), COMMIT, COMMIT), false);

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan(tempDir.resolve("work"), tools).launch(cppEntry(freePort()),
                new MaterializedSources(List.of(library(libraryDir), server(serverDir, true)))));
        assertTrue(ex.getMessage().contains("cmake configure"), "the build ran: " + ex.getMessage());
    }

    // ------------------------------------------------------------------
    // Fixtures.
    // ------------------------------------------------------------------

    private static CppLaunchPlan plan(Path work, Tools tools) {
        return new CppLaunchPlan(work, "s3ec", tools.git.toString(), tools.cmake.toString(), 6,
            new SubprocessLauncher(Duration.ofSeconds(5)));
    }

    private static ConfigurationEntry cppEntry(int port) {
        return new ConfigurationEntry("cpp", 3, port, null, null, null, null);
    }

    /** The aws-sdk-cpp library, cloned at {@code directory}. */
    private static MaterializedSources.Success library(Path directory) {
        return new MaterializedSources.Success(ComponentId.library("cpp"),
            new SourcePlan.Clone("https://github.com/aws/aws-sdk-cpp", "main", "."),
            ResolutionReason.CONFIGURATION_ENTRY, directory, COMMIT, "main", null);
    }

    /** The server, from a working tree at {@code directory}. */
    private static MaterializedSources.Success server(Path directory, boolean dirty) {
        return new MaterializedSources.Success(ComponentId.server("cpp"),
            new SourcePlan.WorkingTree(directory, "."), ResolutionReason.CONFIGURATION_ENTRY,
            directory, COMMIT, "main", dirty);
    }

    /**
     * Stand-in {@code git} and {@code cmake} that append each call and its
     * directory to {@code calls}. The configure exits with {@code configureExit};
     * the build installs a stand-in server, which prints its arguments and
     * directory and exits 3 at once, so no test ever starts a real server.
     */
    private record Tools(Path git, Path cmake, Path fakeServer, Path calls) {
        static Tools create(Path tempDir, int configureExit) throws Exception {
            Path calls = tempDir.resolve("calls.log");
            Path fakeServer = script(tempDir.resolve("fake-server"),
                "echo \"server $* cwd=$(pwd -P)\"\nexit 3");
            Path git = script(tempDir.resolve("git"),
                "echo \"git $* cwd=$(pwd -P)\" >> '" + calls + "'");
            Path cmake = script(tempDir.resolve("cmake"),
                "echo \"cmake $* cwd=$(pwd -P)\" >> '" + calls + "'\n"
                    + "if [ \"$1\" = -S ]; then exit " + configureExit + "; fi\n"
                    + "if [ \"$1\" = --build ]; then mkdir -p \"$2\" && cp '" + fakeServer + "' \"$2/$4\"; fi");
            return new Tools(git, cmake, fakeServer, calls);
        }

        /** Puts the stand-in server where a finished build leaves the binary. */
        void installServer(Path serverDir) throws Exception {
            Path binary = CppLaunchPlan.serverBinary(serverDir, "s3ec-server");
            Files.createDirectories(binary.getParent());
            Files.copy(fakeServer, binary);
            Files.setPosixFilePermissions(binary, PosixFilePermissions.fromString("rwxr-xr-x"));
        }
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
