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
 * The PHP {@code Language_Server} launch plan: installs a Composer server
 * against the resolved PHP library and runs it on PHP's built-in web server,
 * from the run's <em>resolved</em> sources.
 *
 * <ol>
 *   <li><b>Resolve.</b> The library directory (for example the materialized
 *       aws-sdk-php clone) and the server directory come from the
 *       {@link MaterializedSources}; a missing component is a {@code RESOLVE}
 *       launch failure.</li>
 *   <li><b>Install.</b> {@code composer update --no-interaction --no-progress}
 *       in the server directory, with {@value #LIBRARY_DIR_VARIABLE} set to the
 *       library directory. The server's {@code composer.json} names
 *       {@code $TEST_SERVER_LIBRARY_DIR} as a path repository, so Composer links
 *       that library into {@code vendor/}. The server commits no
 *       {@code composer.lock}, and {@code update} resolves afresh instead of
 *       reusing a lock written for another library path. A stamp in the server
 *       directory skips the step when the library path and both commits are
 *       unchanged. A failing step is a {@code BUILD} launch failure carrying the
 *       tool output.</li>
 *   <li><b>Launch.</b> {@code php -d display_errors=0 -S 127.0.0.1:<port>
 *       src/index.php} from the server directory, via the shared
 *       {@link SubprocessLauncher} (port probe, TCP readiness, process-tree
 *       teardown). The server listens on loopback only. PHP warnings go to the
 *       server log instead of into responses, whatever the machine's
 *       {@code php.ini} says.</li>
 * </ol>
 *
 * <p>Command construction is pure ({@code static} builders) so the exact
 * subprocess invocations are unit-testable without PHP; the end-to-end launch
 * is exercised by the orchestrated run.
 */
public final class PhpLaunchPlan implements Launcher {

    /** The environment variable the server's {@code composer.json} reads the library path from. */
    static final String LIBRARY_DIR_VARIABLE = "TEST_SERVER_LIBRARY_DIR";

    /** The composer executable (resolved from PATH). */
    static final String DEFAULT_COMPOSER = "composer";

    /** The php executable (resolved from PATH). */
    static final String DEFAULT_PHP = "php";

    /** The router script PHP's built-in web server runs for every request, relative to the server directory. */
    static final String ROUTER_SCRIPT = "src/index.php";

    /** The autoloader the install writes, relative to the server directory. */
    static final String AUTOLOADER = "vendor/autoload.php";

    private static final String SERVER_LOG_NAME = "php-server.log";

    /** Cap on the tool output carried in a BUILD failure message. */
    private static final int MAX_FAILURE_OUTPUT_CHARS = 4000;

    private final Path workDirectory;
    private final String product;
    private final String composer;
    private final String php;
    private final SubprocessLauncher subprocessLauncher;

    /**
     * @param workDirectory scratch directory owned by this plan; hosts the
     *                      server log
     * @param product       the SDK product identifier — the install stamp in
     *                      the server directory is {@code .<product>-build-stamp}
     */
    public PhpLaunchPlan(Path workDirectory, String product) {
        this(workDirectory, product, DEFAULT_COMPOSER, DEFAULT_PHP, new SubprocessLauncher());
    }

    /**
     * @param workDirectory      scratch directory owned by this plan
     * @param product            the SDK product identifier
     * @param composer           the composer executable
     * @param php                the php executable
     * @param subprocessLauncher the shared launch machinery (injectable
     *                           readiness timeout for tests)
     */
    public PhpLaunchPlan(Path workDirectory, String product, String composer, String php,
            SubprocessLauncher subprocessLauncher) {
        if (workDirectory == null) {
            throw new IllegalArgumentException("workDirectory is required");
        }
        if (product == null || product.isBlank()) {
            throw new IllegalArgumentException("product is required");
        }
        if (composer == null || composer.isBlank()) {
            throw new IllegalArgumentException("composer is required");
        }
        if (php == null || php.isBlank()) {
            throw new IllegalArgumentException("php is required");
        }
        if (subprocessLauncher == null) {
            throw new IllegalArgumentException("subprocessLauncher is required");
        }
        this.workDirectory = workDirectory;
        this.product = product;
        this.composer = composer;
        this.php = php;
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

        // 2. Install: composer update against the resolved library. Skipped
        //    when the stamp shows this library path and these commits are
        //    already installed.
        BuildStamp stamp = new BuildStamp(serverDir, product);
        String inputs = stampInputs(libraryDir, library.commit(), server.commit());
        boolean dirty = Boolean.TRUE.equals(library.dirty()) || Boolean.TRUE.equals(server.dirty());
        if (!stamp.upToDate(inputs, dirty, List.of(serverDir.resolve(AUTOLOADER)))) {
            runBuildStep(language, String.join(" ", installCommand(composer)), installCommand(composer),
                serverDir, installEnvironment(libraryDir));
            stamp.write(language, inputs, dirty);
        }

        // 3. Launch: PHP's built-in web server on loopback, via the shared
        //    probe/spawn/readiness/teardown.
        ProcessBuilder process = new ProcessBuilder(serverCommand(php, entry.port()));
        process.directory(serverDir.toFile());
        process.redirectErrorStream(true);
        process.redirectOutput(workDirectory.resolve(SERVER_LOG_NAME).toFile());
        return subprocessLauncher.launch(language, entry.port(), process);
    }

    // ------------------------------------------------------------------
    // Pure command construction (unit-testable without PHP).
    // ------------------------------------------------------------------

    /** {@code composer update --no-interaction --no-progress} (server directory). */
    static List<String> installCommand(String composer) {
        return List.of(composer, "update", "--no-interaction", "--no-progress");
    }

    /** The install's added environment: {@value #LIBRARY_DIR_VARIABLE} names the library. */
    static Map<String, String> installEnvironment(Path libraryDir) {
        return Map.of(LIBRARY_DIR_VARIABLE, libraryDir.toString());
    }

    /** {@code php -d display_errors=0 -S 127.0.0.1:<port> src/index.php}. */
    static List<String> serverCommand(String php, int port) {
        return List.of(php, "-d", "display_errors=0", "-S", "127.0.0.1:" + port, ROUTER_SCRIPT);
    }

    /**
     * What the install stamp records: the library path (the {@code vendor/}
     * link points there) and the library and server commits.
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
