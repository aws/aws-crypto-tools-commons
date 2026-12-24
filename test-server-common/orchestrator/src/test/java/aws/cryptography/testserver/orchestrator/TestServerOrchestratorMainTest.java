package aws.cryptography.testserver.orchestrator;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.orchestrator.launch.CLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.CppLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.CppShimLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.DotnetLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.GoLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.JavaLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.Launcher;
import aws.cryptography.testserver.orchestrator.launch.LauncherFactory;
import aws.cryptography.testserver.orchestrator.launch.NodeLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.PhpLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.PythonLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.RubyLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.RustLaunchPlan;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Unit tests for the launch plans {@link TestServerOrchestratorMain} wires by
 * language name.
 */
class TestServerOrchestratorMainTest {

    private static LauncherFactory launchers(Path buildDir) {
        return TestServerOrchestratorMain.launchers(buildDir, buildDir.resolve("model"), "s3ec");
    }

    @Test
    @DisplayName("each language gets the launch plan for its kind of server, and an unknown one gets none")
    void eachLanguageGetsItsLaunchPlan(@TempDir Path buildDir) {
        Map<String, Class<? extends Launcher>> expected = new LinkedHashMap<>();
        expected.put("java", JavaLaunchPlan.class);
        expected.put("java-transition", JavaLaunchPlan.class);
        expected.put("python", PythonLaunchPlan.class);
        expected.put("rust", RustLaunchPlan.class);
        expected.put("rust-cpp", CppShimLaunchPlan.class);
        expected.put("javascript", NodeLaunchPlan.class);
        expected.put("c", CLaunchPlan.class);
        expected.put("net", DotnetLaunchPlan.class);
        expected.put("net-transition", DotnetLaunchPlan.class);
        expected.put("rust-dafny", RustLaunchPlan.class);
        expected.put("go", GoLaunchPlan.class);
        expected.put("go-transition", GoLaunchPlan.class);
        expected.put("php", PhpLaunchPlan.class);
        expected.put("php-transition", PhpLaunchPlan.class);
        expected.put("ruby", RubyLaunchPlan.class);
        expected.put("ruby-transition", RubyLaunchPlan.class);
        expected.put("cpp", CppLaunchPlan.class);
        expected.put("cpp-transition", CppLaunchPlan.class);
        expected.put("java-native", JavaLaunchPlan.class);

        LauncherFactory launchers = launchers(buildDir);
        expected.forEach((language, plan) -> {
            Launcher launcher = launchers.launcherFor(language)
                .orElseThrow(() -> new AssertionError(language + " has no launch plan"));
            assertEquals(plan, launcher.getClass(), language + " uses " + plan.getSimpleName());
        });
        assertTrue(launchers.launcherFor("cobol").isEmpty(), "an unknown language has no launch plan");
    }

    @Test
    @DisplayName("every transition language gets its own copy of its launch plan")
    void transitionLanguagesGetTheirOwnPlans(@TempDir Path buildDir) {
        LauncherFactory launchers = launchers(buildDir);
        assertNotSame(launchers.launcherFor("java").orElseThrow(),
            launchers.launcherFor("java-transition").orElseThrow(),
            "java-transition builds in its own work directory");
        assertNotSame(launchers.launcherFor("go").orElseThrow(),
            launchers.launcherFor("go-transition").orElseThrow(),
            "go-transition builds in its own work directory");
        assertNotSame(launchers.launcherFor("php").orElseThrow(),
            launchers.launcherFor("php-transition").orElseThrow(),
            "php-transition runs from its own work directory");
        assertNotSame(launchers.launcherFor("net").orElseThrow(),
            launchers.launcherFor("net-transition").orElseThrow(),
            "net-transition builds in its own work directory");
        assertNotSame(launchers.launcherFor("ruby").orElseThrow(),
            launchers.launcherFor("ruby-transition").orElseThrow(),
            "ruby-transition runs from its own work directory");
        assertNotSame(launchers.launcherFor("cpp").orElseThrow(),
            launchers.launcherFor("cpp-transition").orElseThrow(),
            "cpp-transition builds in its own work directory");
    }
}
