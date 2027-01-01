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
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Unit tests for {@link DotnetLaunchPlan}: the pure command construction
 * reproduces the .NET library's own transpile pipeline (submodule init +
 * {@code setup_net} + {@code transpile_net}) and the server Makefile's
 * {@code build-server}/run recipes, the {@code dafny}-on-PATH gate is pure over
 * a constructed PATH, and a run whose materialized sources lack the server
 * directory is a {@code RESOLVE} launch failure naming the language — all
 * without running a real Dafny transpile (the end-to-end launch is exercised
 * by the orchestrated run).
 */
class DotnetLaunchPlanTest {

    private static final Path SERVER =
        Path.of("/scratch/clones/aws-encryption-sdk/esdk-test-servers/net");

    // ------------------------------------------------------------------
    // Pure command construction (the repo's net pipeline + the Makefile).
    // ------------------------------------------------------------------

    @Test
    @DisplayName("the library restores with make setup_net and transpiles its implementation and dependencies")
    void setupAndTranspile() {
        assertEquals(List.of("make", "setup_net"),
            DotnetLaunchPlan.setupCommand("make"));
        assertEquals(List.of("make", "_with_extern_pre_transpile", "transpile_implementation_net",
                "transpile_dependencies_net", "_with_extern_post_transpile", "CORES=4"),
            DotnetLaunchPlan.transpileCommand("make"));
    }

    @Test
    @DisplayName("the server builds with dotnet build EsdkTestServer.csproj -c Release, like build-server, reusing no MSBuild node")
    void build() {
        assertEquals(
            List.of("dotnet", "build", "EsdkTestServer.csproj", "-c", "Release", "-nodeReuse:false"),
            DotnetLaunchPlan.buildCommand("dotnet", "EsdkTestServer.csproj", Optional.empty()));
    }

    @Test
    @DisplayName("a library in another clone is passed to the build as -p:TestServerLibraryDir")
    void buildWithSeparateLibrary() {
        assertEquals(
            List.of("dotnet", "build", "S3ecTestServer.csproj", "-c", "Release", "-nodeReuse:false",
                "-p:TestServerLibraryDir=/scratch/clones/amazon-s3-encryption-client-dotnet"),
            DotnetLaunchPlan.buildCommand("dotnet", "S3ecTestServer.csproj",
                Optional.of(Path.of("/scratch/clones/amazon-s3-encryption-client-dotnet"))));
    }

    @Test
    @DisplayName("the library is separate only when it was materialized under another root than the server")
    void separateLibrary() {
        MaterializedSources.Success esdkServer = clone(ComponentId.server("net"),
            "https://github.com/aws/aws-encryption-sdk", "/scratch/clones/aws-encryption-sdk", "esdk-test-servers/net");
        MaterializedSources.Success esdkLibrary = clone(ComponentId.library("net"),
            "https://github.com/aws/aws-encryption-sdk", "/scratch/clones/aws-encryption-sdk", "AwsEncryptionSDK/runtimes/net");
        assertTrue(DotnetLaunchPlan.separateLibrary(esdkServer, Optional.of(esdkLibrary)).isEmpty(),
            "a library in the server's own clone is not passed to the build");

        MaterializedSources.Success s3ecServer = clone(ComponentId.server("net"),
            "https://github.com/aws/aws-crypto-tools-commons", "/scratch/clones/aws-crypto-tools-commons",
            "s3ec/test-server/servers/net-v4-server");
        MaterializedSources.Success s3ecLibrary = clone(ComponentId.library("net"),
            "https://github.com/aws/amazon-s3-encryption-client-dotnet", "/scratch/clones/dotnet", ".");
        assertEquals(Optional.of(s3ecLibrary), DotnetLaunchPlan.separateLibrary(s3ecServer, Optional.of(s3ecLibrary)),
            "a library in another clone is passed to the build");
        assertTrue(DotnetLaunchPlan.separateLibrary(s3ecServer, Optional.empty()).isEmpty(),
            "no materialized library, nothing to pass");
    }

    @Test
    @DisplayName("the build stamp records a separate library's commit after the server's")
    void stampCommits() {
        assertEquals("server-commit", DotnetLaunchPlan.stampCommits("server-commit", Optional.empty()));
        assertEquals("server-commit library-commit",
            DotnetLaunchPlan.stampCommits("server-commit", Optional.of("library-commit")));
    }

    @Test
    @DisplayName("the server runs as dotnet <server>/bin/Release/net8.0/EsdkTestServer.dll <port>")
    void serverCommand() {
        assertEquals(
            List.of("dotnet",
                SERVER.resolve("bin/Release/net8.0/EsdkTestServer.dll").toString(), "8097"),
            DotnetLaunchPlan.serverCommand("dotnet", SERVER, 8097, "bin/Release/net8.0/EsdkTestServer.dll"));
    }

    @Test
    @DisplayName("with coverage on, the server runs under dotnet-coverage collect")
    void coverageCommand() {
        Path directory = Path.of("/coverage/net");
        List<String> server = DotnetLaunchPlan.serverCommand("dotnet", SERVER, 8097,
            "bin/Release/net8.0/EsdkTestServer.dll");
        assertEquals(
            List.of("/tools/dotnet-coverage", "collect",
                "--settings", "/coverage/net/coverage.settings.xml",
                "--output", "/coverage/net/net-1.coverage", "--session-id", "testserver-net-8097", "--",
                "dotnet", SERVER.resolve("bin/Release/net8.0/EsdkTestServer.dll").toString(), "8097"),
            DotnetLaunchPlan.coverageCommand("/tools/dotnet-coverage", directory, "net-1.coverage",
                "testserver-net-8097", server));
    }

    @Test
    @DisplayName("coverage instruments each project's assembly, named by <AssemblyName> or the project file")
    void coverageAssemblies(@TempDir Path tempDir) throws IOException {
        Files.createDirectories(tempDir.resolve("tests"));
        Files.writeString(tempDir.resolve("ESDK.csproj"),
            "<Project><PropertyGroup><AssemblyName>AWS.Cryptography.EncryptionSDK</AssemblyName></PropertyGroup></Project>");
        Files.writeString(tempDir.resolve("tests/Tests.csproj"), "<Project></Project>");

        List<String> names = DotnetLaunchPlan.assemblyNames(tempDir);

        assertEquals(List.of("AWS.Cryptography.EncryptionSDK", "Tests"), names);
        String settings = DotnetLaunchPlan.coverageSettings(names);
        assertTrue(settings.contains("<ModulePath>.*[\\\\/]AWS\\.Cryptography\\.EncryptionSDK\\.dll$</ModulePath>"),
            settings);
        assertTrue(settings.contains("<ModulePath>.*[\\\\/]Tests\\.dll$</ModulePath>"), settings);
    }

    // ------------------------------------------------------------------
    // The dafny-on-PATH gate (pure over a constructed PATH).
    // ------------------------------------------------------------------

    @Test
    @DisplayName("an executable dafny on a PATH entry is found")
    void dafnyOnPath(@TempDir Path tempDir) throws IOException {
        Path dafny = tempDir.resolve("dafny");
        Files.writeString(dafny, "");
        Files.setPosixFilePermissions(dafny, Set.of(
            PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_EXECUTE));
        String path = "/nonexistent" + File.pathSeparator + tempDir;

        assertTrue(DafnyProject.commandOnPath("dafny", path));
    }

    @Test
    @DisplayName("a missing or empty PATH yields dafny-not-found")
    void dafnyAbsent(@TempDir Path tempDir) {
        assertFalse(DafnyProject.commandOnPath("dafny", null));
        assertFalse(DafnyProject.commandOnPath("dafny", ""));
        assertFalse(DafnyProject.commandOnPath("dafny", tempDir.toString()),
            "a PATH entry without a dafny executable must not match");
    }

    // ------------------------------------------------------------------
    // RESOLVE failure path (Requirement 2.5): missing materialized sources
    // abort before the dafny gate or any make step runs.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("a run with no materialized net server is a RESOLVE failure naming the language")
    void missingServerIsResolveFailure(@TempDir Path tempDir) {
        DotnetLaunchPlan plan = new DotnetLaunchPlan(tempDir, "esdk", "dotnet", "make",
            new SubprocessLauncher(Duration.ofSeconds(1)));
        MaterializedSources sources = new MaterializedSources(List.of());

        ServerLaunchException ex = assertThrows(ServerLaunchException.class,
            () -> plan.launch(netEntry(), sources));
        assertEquals(ServerLaunchException.Category.RESOLVE, ex.category());
        assertEquals("net", ex.language(), "the abort must name the language");
        assertTrue(ex.getMessage().contains("server:net"),
            "the abort must identify the missing component");
    }

    // ------------------------------------------------------------------
    // Build stamp guard: pure over a constructed server directory.
    // ------------------------------------------------------------------

    @Test
    @DisplayName("the build is up to date only when the stamp holds the exact commit, the assembly exists, and the source is clean")
    void buildUpToDate(@TempDir Path serverDir) throws Exception {
        String commit = "0123456789abcdef0123456789abcdef01234567";
        String dllPath = "bin/Release/net8.0/EsdkTestServer.dll";

        assertFalse(DotnetLaunchPlan.buildUpToDate(serverDir, commit, null, ".esdk-build-stamp", dllPath),
            "no stamp, no assembly: build required");

        Path dll = serverDir.resolve(dllPath);
        Files.createDirectories(dll.getParent());
        Files.writeString(dll, "assembly");
        assertFalse(DotnetLaunchPlan.buildUpToDate(serverDir, commit, null, ".esdk-build-stamp", dllPath),
            "assembly without a stamp: build required");

        Files.writeString(serverDir.resolve(".esdk-build-stamp"), commit + "\n");
        assertTrue(DotnetLaunchPlan.buildUpToDate(serverDir, commit, null, ".esdk-build-stamp", dllPath),
            "matching stamp + assembly (clone): build skipped");

        assertTrue(DotnetLaunchPlan.buildUpToDate(serverDir, commit, Boolean.FALSE, ".esdk-build-stamp", dllPath),
            "matching stamp + assembly + clean working tree: build skipped");

        assertFalse(DotnetLaunchPlan.buildUpToDate(serverDir, commit, Boolean.TRUE, ".esdk-build-stamp", dllPath),
            "matching stamp but dirty working tree: build required (uncommitted source may not match the stamped commit)");

        assertFalse(DotnetLaunchPlan.buildUpToDate(serverDir, "f".repeat(40), null, ".esdk-build-stamp", dllPath),
            "a different commit never reuses the stamped build");

        Files.delete(dll);
        assertFalse(DotnetLaunchPlan.buildUpToDate(serverDir, commit, null, ".esdk-build-stamp", dllPath),
            "matching stamp without the assembly: build required");
    }

    // ------------------------------------------------------------------
    // Fixtures.
    // ------------------------------------------------------------------

    private static ConfigurationEntry netEntry() {
        return new ConfigurationEntry("net", 5, 8097, null, null, null, null);
    }

    /** A cloned component at {@code <cloneRoot>/<path>}. */
    private static MaterializedSources.Success clone(ComponentId component, String url, String cloneRoot,
            String path) {
        return new MaterializedSources.Success(component,
            new SourcePlan.Clone(url, "main", path), ResolutionReason.CONFIGURATION_ENTRY,
            Path.of(cloneRoot).resolve(path).normalize(), "0123456789abcdef0123456789abcdef01234567",
            "main", null);
    }

    @Test
    @DisplayName("the transpile inputs change with the Dafny sources, not with the test server")
    void transpileInputsTrackOnlyTheTranspiledSources(@TempDir Path repo) throws Exception {
        git(repo, "init", "-q");
        Files.createDirectories(repo.resolve("AwsEncryptionSDK/dafny"));
        Files.createDirectories(repo.resolve("esdk-test-servers/net"));
        Files.writeString(repo.resolve("AwsEncryptionSDK/dafny/Index.dfy"), "module A {}");
        Files.writeString(repo.resolve("SharedMakefileV2.mk"), "");
        Files.writeString(repo.resolve("esdk-test-servers/net/Program.cs"), "// v1");
        commitAll(repo);
        String initial = DotnetLaunchPlan.transpileInputs(repo, repo.resolve("AwsEncryptionSDK"));

        Files.writeString(repo.resolve("esdk-test-servers/net/Program.cs"), "// v2");
        commitAll(repo);
        assertEquals(initial, DotnetLaunchPlan.transpileInputs(repo, repo.resolve("AwsEncryptionSDK")));

        Files.writeString(repo.resolve("AwsEncryptionSDK/dafny/Index.dfy"), "module B {}");
        commitAll(repo);
        assertNotEquals(initial, DotnetLaunchPlan.transpileInputs(repo, repo.resolve("AwsEncryptionSDK")));
    }

    private static void commitAll(Path repo) throws Exception {
        git(repo, "add", "-A");
        git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
            "commit", "-q", "-m", "c");
    }

    private static void git(Path repo, String... args) throws Exception {
        List<String> command = new java.util.ArrayList<>(List.of("git"));
        command.addAll(List.of(args));
        Process process = new ProcessBuilder(command).directory(repo.toFile())
            .redirectErrorStream(true).start();
        process.getInputStream().readAllBytes();
        assertEquals(0, process.waitFor(), "git " + String.join(" ", args));
    }
}
