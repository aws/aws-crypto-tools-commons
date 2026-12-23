package aws.cryptography.testserver.orchestrator.launch;

import aws.cryptography.testserver.orchestrator.config.ConfigurationEntry;
import aws.cryptography.testserver.orchestrator.source.ComponentId;
import aws.cryptography.testserver.orchestrator.source.MaterializedSources;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * The C++ {@code Language_Server} launch plan: builds a CMake server against
 * the resolved C++ library and runs it, from the run's <em>resolved</em>
 * sources.
 *
 * <ol>
 *   <li><b>Resolve.</b> The library directory (for example the materialized
 *       aws-sdk-cpp clone) and the server directory come from the
 *       {@link MaterializedSources}; a missing component is a {@code RESOLVE}
 *       launch failure.</li>
 *   <li><b>Submodules.</b> {@code git submodule update --init --recursive
 *       --depth 1 --jobs 8} in the library's repository root: the orchestrator
 *       clones without submodules, and aws-sdk-cpp builds its CRT dependencies
 *       from them.</li>
 *   <li><b>Configure.</b> {@code cmake -S <server> -B <server>/build
 *       -DTEST_SERVER_LIBRARY_DIR=<library>}. The server's
 *       {@code CMakeLists.txt} builds the library as a subdirectory. The
 *       submodule update and the configure both write into the library clone
 *       (aws-sdk-cpp's configure generates {@code SDKConfig.h} in its source
 *       tree), so languages that share a clone run these two steps one at a
 *       time.</li>
 *   <li><b>Build.</b> {@code cmake --build <server>/build --target
 *       <product>-server --parallel <cores>}, which only reads the clone, so
 *       servers build at the same time. A stamp in the server directory skips
 *       the submodule, configure, and build steps when the library path and
 *       both commits are unchanged and the binary exists. A failing step is a
 *       {@code BUILD} launch failure carrying the tool output.</li>
 *   <li><b>Launch.</b> {@code <server>/build/<product>-server <port>} from the
 *       server directory, via the shared {@link SubprocessLauncher} (port probe,
 *       TCP readiness, process-tree teardown). The server binds to loopback
 *       itself.</li>
 * </ol>
 *
 * <p>Command construction is pure ({@code static} builders) so the exact
 * subprocess invocations are unit-testable without a C++ toolchain; the
 * end-to-end launch is exercised by the orchestrated run.
 */
public final class CppLaunchPlan implements Launcher {

    /** The CMake variable the server's {@code CMakeLists.txt} reads the library path from. */
    static final String LIBRARY_DIR_VARIABLE = "TEST_SERVER_LIBRARY_DIR";

    /** The git executable (resolved from PATH). */
    static final String DEFAULT_GIT = "git";

    /** The cmake executable (resolved from PATH). */
    static final String DEFAULT_CMAKE = "cmake";

    /** The CMake build tree, relative to the server directory. */
    static final String BUILD_DIR = "build";

    private static final String SERVER_LOG_NAME = "cpp-server.log";

    /** Cap on the tool output carried in a BUILD failure message. */
    private static final int MAX_FAILURE_OUTPUT_CHARS = 4000;

    /**
     * One monitor per library clone: the submodule update and the configure
     * write into it, so two languages never run them at once.
     */
    private static final ConcurrentMap<Path, Object> LIBRARY_LOCKS = new ConcurrentHashMap<>();

    private final Path workDirectory;
    private final String product;
    private final String serverBinaryName;
    private final String git;
    private final String cmake;
    private final int jobs;
    private final SubprocessLauncher subprocessLauncher;

    /**
     * @param workDirectory scratch directory owned by this plan; hosts the
     *                      server log
     * @param product       the SDK product identifier: the server's CMake
     *                      target is {@code <product>-server}, and the build
     *                      stamp in the server directory is
     *                      {@code .<product>-build-stamp}
     */
    public CppLaunchPlan(Path workDirectory, String product) {
        this(workDirectory, product, DEFAULT_GIT, DEFAULT_CMAKE,
            Runtime.getRuntime().availableProcessors(), new SubprocessLauncher());
    }

    /**
     * @param workDirectory      scratch directory owned by this plan
     * @param product            the SDK product identifier
     * @param git                the git executable
     * @param cmake              the cmake executable
     * @param jobs               the build's parallel jobs
     * @param subprocessLauncher the shared launch machinery (injectable
     *                           readiness timeout for tests)
     */
    public CppLaunchPlan(Path workDirectory, String product, String git, String cmake, int jobs,
            SubprocessLauncher subprocessLauncher) {
        if (workDirectory == null) {
            throw new IllegalArgumentException("workDirectory is required");
        }
        if (product == null || product.isBlank()) {
            throw new IllegalArgumentException("product is required");
        }
        if (git == null || git.isBlank()) {
            throw new IllegalArgumentException("git is required");
        }
        if (cmake == null || cmake.isBlank()) {
            throw new IllegalArgumentException("cmake is required");
        }
        if (jobs < 1) {
            throw new IllegalArgumentException("jobs must be at least 1");
        }
        if (subprocessLauncher == null) {
            throw new IllegalArgumentException("subprocessLauncher is required");
        }
        this.workDirectory = workDirectory;
        this.product = product;
        this.serverBinaryName = product + "-server";
        this.git = git;
        this.cmake = cmake;
        this.jobs = jobs;
        this.subprocessLauncher = subprocessLauncher;
    }

    @Override
    public LaunchedServer launch(ConfigurationEntry entry, MaterializedSources sources)
            throws ServerLaunchException {
        String language = entry.language();

        // 1. Resolve the materialized library + server directories.
        MaterializedSources.Success library = sources.successOf(ComponentId.library(language))
            .orElseThrow(() -> missingComponent(language, ComponentId.library(language)));
        MaterializedSources.Success server = sources.successOf(ComponentId.server(language))
            .orElseThrow(() -> missingComponent(language, ComponentId.server(language)));
        Path libraryDir = library.directory().toAbsolutePath().normalize();
        Path libraryRoot = library.root().toAbsolutePath().normalize();
        Path serverDir = server.directory().toAbsolutePath().normalize();

        try {
            Files.createDirectories(workDirectory);
        } catch (IOException e) {
            throw new ServerLaunchException(language, ServerLaunchException.Category.BUILD,
                "failed to create the " + language + " launch work directory "
                    + workDirectory + ": " + e.getMessage(), e);
        }

        // 2. Submodules, configure, and build. Skipped when the stamp shows this
        //    library path and these commits are already built.
        BuildStamp stamp = new BuildStamp(serverDir, product);
        String inputs = stampInputs(libraryDir, library.commit(), server.commit());
        boolean dirty = Boolean.TRUE.equals(library.dirty()) || Boolean.TRUE.equals(server.dirty());
        Path binary = serverBinary(serverDir, serverBinaryName);
        if (!stamp.upToDate(inputs, dirty, List.of(binary))) {
            synchronized (LIBRARY_LOCKS.computeIfAbsent(libraryRoot, root -> new Object())) {
                runBuildStep(language, String.join(" ", submoduleCommand(git)), submoduleCommand(git),
                    libraryRoot);
                runBuildStep(language, "cmake configure", configureCommand(cmake, serverDir, libraryDir),
                    serverDir);
            }
            List<String> build = buildCommand(cmake, serverDir, serverBinaryName, jobs);
            runBuildStep(language, "cmake --build --target " + serverBinaryName, build, serverDir);
            stamp.write(language, inputs, dirty);
        }

        // 3. Launch: <server>/build/<product>-server <port>, via the shared
        //    probe/spawn/readiness/teardown.
        ProcessBuilder process = new ProcessBuilder(serverCommand(serverDir, serverBinaryName, entry.port()));
        process.directory(serverDir.toFile());
        process.redirectErrorStream(true);
        process.redirectOutput(workDirectory.resolve(SERVER_LOG_NAME).toFile());
        return subprocessLauncher.launch(language, entry.port(), process);
    }

    // ------------------------------------------------------------------
    // Pure command construction (unit-testable without a C++ toolchain).
    // ------------------------------------------------------------------

    /** {@code git submodule update --init --recursive --depth 1 --jobs 8} (library repository root). */
    static List<String> submoduleCommand(String git) {
        return List.of(git, "submodule", "update", "--init", "--recursive", "--depth", "1", "--jobs", "8");
    }

    /** {@code cmake -S <server> -B <server>/build -DTEST_SERVER_LIBRARY_DIR=<library>}. */
    static List<String> configureCommand(String cmake, Path serverDir, Path libraryDir) {
        return List.of(cmake, "-S", serverDir.toString(), "-B", buildDirectory(serverDir).toString(),
            "-D" + LIBRARY_DIR_VARIABLE + "=" + libraryDir);
    }

    /** {@code cmake --build <server>/build --target <binary> --parallel <jobs>}. */
    static List<String> buildCommand(String cmake, Path serverDir, String serverBinaryName, int jobs) {
        return List.of(cmake, "--build", buildDirectory(serverDir).toString(),
            "--target", serverBinaryName, "--parallel", String.valueOf(jobs));
    }

    /** {@code <server>/build/<binary> <port>}. */
    static List<String> serverCommand(Path serverDir, String serverBinaryName, int port) {
        return List.of(serverBinary(serverDir, serverBinaryName).toString(), String.valueOf(port));
    }

    /** The CMake build tree, {@code <server>/build}. */
    static Path buildDirectory(Path serverDir) {
        return serverDir.resolve(BUILD_DIR);
    }

    /** The server binary the build writes, {@code <server>/build/<binary>}. */
    static Path serverBinary(Path serverDir, String serverBinaryName) {
        return buildDirectory(serverDir).resolve(serverBinaryName);
    }

    /**
     * What the build stamp records: the library path (the CMake cache points
     * there) and the library and server commits.
     */
    static String stampInputs(Path libraryDir, String libraryCommit, String serverCommit) {
        return libraryDir + " " + libraryCommit + " " + serverCommit;
    }

    // ------------------------------------------------------------------
    // Build-step execution.
    // ------------------------------------------------------------------

    private static ServerLaunchException missingComponent(String language, ComponentId component) {
        return new ServerLaunchException(language, ServerLaunchException.Category.RESOLVE,
            "the " + language + " Language_Server launch requires the resolved '" + component
                + "' directory, but that component was not materialized for this run");
    }

    /**
     * Run the synchronous step to completion in {@code buildDir}. A step that
     * cannot start, is interrupted, or exits non-zero is a {@code BUILD}
     * launch failure naming the step and carrying the tool output.
     */
    private void runBuildStep(String language, String step, List<String> command, Path buildDir)
            throws ServerLaunchException {
        Instant startedAt = Instant.now();
        try {
            ProcessBuilder builder = new ProcessBuilder(command);
            builder.directory(buildDir.toFile());
            builder.redirectErrorStream(true);

            Process process;
            try {
                process = builder.start();
            } catch (IOException e) {
                throw new ServerLaunchException(language, ServerLaunchException.Category.BUILD,
                    buildFailureMessage(language, step, command, e.getMessage()), e);
            }

            String output;
            int exitCode;
            try {
                output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                exitCode = process.waitFor();
            } catch (IOException e) {
                process.destroyForcibly();
                throw new ServerLaunchException(language, ServerLaunchException.Category.BUILD,
                    buildFailureMessage(language, step, command, e.getMessage()), e);
            } catch (InterruptedException e) {
                process.destroyForcibly();
                Thread.currentThread().interrupt();
                throw new ServerLaunchException(language, ServerLaunchException.Category.BUILD,
                    buildFailureMessage(language, step, command, "interrupted while waiting"), e);
            }

            if (exitCode != 0) {
                throw new ServerLaunchException(language, ServerLaunchException.Category.BUILD,
                    buildFailureMessage(language, step, command,
                        "exit code " + exitCode + "; output:\n" + tail(output)));
            }
        } finally {
            LaunchTimings.log(language, step, startedAt);
        }
    }

    private static String buildFailureMessage(String language, String step,
            List<String> command, String detail) {
        return "the " + language + " Language_Server build step '" + step
            + "' failed (" + String.join(" ", command) + "): " + detail;
    }

    private static String tail(String output) {
        String trimmed = output.strip();
        if (trimmed.length() <= MAX_FAILURE_OUTPUT_CHARS) {
            return trimmed;
        }
        return "..." + trimmed.substring(trimmed.length() - MAX_FAILURE_OUTPUT_CHARS);
    }
}
