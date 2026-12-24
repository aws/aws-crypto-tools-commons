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
import java.util.Map;

/**
 * The Ruby {@code Language_Server} launch plan: installs a Bundler server
 * against the resolved Ruby library and runs it, from the run's
 * <em>resolved</em> sources.
 *
 * <ol>
 *   <li><b>Resolve.</b> The library directory (for example the materialized
 *       aws-sdk-ruby clone) and the server directory come from the
 *       {@link MaterializedSources}; a missing component is a {@code RESOLVE}
 *       launch failure.</li>
 *   <li><b>Install.</b> {@code bundle install} in the server directory, with
 *       {@value #LIBRARY_DIR_VARIABLE} set to the library directory: the
 *       server's {@code Gemfile} takes the library's gems from that checkout by
 *       path. Bundler skips gems that are already installed, so the step runs
 *       every time and needs no build stamp. A failing step is a {@code BUILD}
 *       launch failure carrying the tool output.</li>
 *   <li><b>Launch.</b> {@code bundle exec ruby app.rb} from the server
 *       directory with {@code PORT} set to the entry's port and
 *       {@value #LIBRARY_DIR_VARIABLE} set again (Bundler reads the
 *       {@code Gemfile} on every run), via the shared {@link SubprocessLauncher}
 *       (port probe, TCP readiness, process-tree teardown). The server binds
 *       to loopback itself.</li>
 * </ol>
 *
 * <p>Command construction is pure ({@code static} builders) so the exact
 * subprocess invocations are unit-testable without Ruby; the end-to-end launch
 * is exercised by the orchestrated run.
 */
public final class RubyLaunchPlan implements Launcher {

    /** The environment variable the server's {@code Gemfile} reads the library path from. */
    static final String LIBRARY_DIR_VARIABLE = "TEST_SERVER_LIBRARY_DIR";

    /** The environment variable the server reads its port from. */
    static final String PORT_VARIABLE = "PORT";

    /** The bundle executable (resolved from PATH). */
    static final String DEFAULT_BUNDLE = "bundle";

    /** The server's entry point, relative to the server directory. */
    static final String SERVER_SCRIPT = "app.rb";

    private static final String SERVER_LOG_NAME = "ruby-server.log";

    /** Cap on the tool output carried in a BUILD failure message. */
    private static final int MAX_FAILURE_OUTPUT_CHARS = 4000;

    private final Path workDirectory;
    private final String bundle;
    private final SubprocessLauncher subprocessLauncher;

    /**
     * @param workDirectory scratch directory owned by this plan; hosts the
     *                      server log
     */
    public RubyLaunchPlan(Path workDirectory) {
        this(workDirectory, DEFAULT_BUNDLE, new SubprocessLauncher());
    }

    /**
     * @param workDirectory      scratch directory owned by this plan
     * @param bundle             the bundle executable
     * @param subprocessLauncher the shared launch machinery (injectable
     *                           readiness timeout for tests)
     */
    public RubyLaunchPlan(Path workDirectory, String bundle, SubprocessLauncher subprocessLauncher) {
        if (workDirectory == null) {
            throw new IllegalArgumentException("workDirectory is required");
        }
        if (bundle == null || bundle.isBlank()) {
            throw new IllegalArgumentException("bundle is required");
        }
        if (subprocessLauncher == null) {
            throw new IllegalArgumentException("subprocessLauncher is required");
        }
        this.workDirectory = workDirectory;
        this.bundle = bundle;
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
        Path serverDir = server.directory();

        try {
            Files.createDirectories(workDirectory);
        } catch (IOException e) {
            throw new ServerLaunchException(language, ServerLaunchException.Category.BUILD,
                "failed to create the " + language + " launch work directory "
                    + workDirectory + ": " + e.getMessage(), e);
        }

        // 2. Install: bundle install against the resolved library.
        runBuildStep(language, String.join(" ", installCommand(bundle)), installCommand(bundle),
            serverDir, installEnvironment(libraryDir));

        // 3. Launch: bundle exec ruby app.rb with PORT set, via the shared
        //    probe/spawn/readiness/teardown.
        ProcessBuilder process = new ProcessBuilder(serverCommand(bundle));
        process.directory(serverDir.toFile());
        process.environment().putAll(serverEnvironment(libraryDir, entry.port()));
        process.redirectErrorStream(true);
        process.redirectOutput(workDirectory.resolve(SERVER_LOG_NAME).toFile());
        return subprocessLauncher.launch(language, entry.port(), process);
    }

    // ------------------------------------------------------------------
    // Pure command construction (unit-testable without Ruby).
    // ------------------------------------------------------------------

    /** {@code bundle install} (server directory). */
    static List<String> installCommand(String bundle) {
        return List.of(bundle, "install");
    }

    /** The install's added environment: {@value #LIBRARY_DIR_VARIABLE} names the library. */
    static Map<String, String> installEnvironment(Path libraryDir) {
        return Map.of(LIBRARY_DIR_VARIABLE, libraryDir.toString());
    }

    /** {@code bundle exec ruby app.rb} (server directory). */
    static List<String> serverCommand(String bundle) {
        return List.of(bundle, "exec", "ruby", SERVER_SCRIPT);
    }

    /** The server's added environment: the library path and {@code PORT}. */
    static Map<String, String> serverEnvironment(Path libraryDir, int port) {
        return Map.of(LIBRARY_DIR_VARIABLE, libraryDir.toString(), PORT_VARIABLE, String.valueOf(port));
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
     * Run the synchronous step to completion in {@code buildDir}, with
     * {@code environment} added to the inherited one. A step that cannot
     * start, is interrupted, or exits non-zero is a {@code BUILD} launch
     * failure naming the step and carrying the tool output.
     */
    private void runBuildStep(String language, String step, List<String> command, Path buildDir,
            Map<String, String> environment) throws ServerLaunchException {
        Instant startedAt = Instant.now();
        try {
            ProcessBuilder builder = new ProcessBuilder(command);
            builder.directory(buildDir.toFile());
            builder.redirectErrorStream(true);
            builder.environment().putAll(environment);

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
