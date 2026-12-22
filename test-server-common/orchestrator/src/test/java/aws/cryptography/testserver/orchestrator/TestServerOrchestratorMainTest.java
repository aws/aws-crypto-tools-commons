package aws.cryptography.testserver.orchestrator;

import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.orchestrator.launch.GoLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.JavaLaunchPlan;
import aws.cryptography.testserver.orchestrator.launch.LauncherFactory;
import java.nio.file.Path;
import java.util.List;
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
    @DisplayName("every wired language has a launch plan, and an unknown one has none")
    void everyWiredLanguageHasALaunchPlan(@TempDir Path buildDir) {
        LauncherFactory launchers = launchers(buildDir);
        for (String language : List.of("java", "java-transition", "python", "rust", "rust-cpp",
                "javascript", "c", "net", "rust-dafny", "go", "go-transition")) {
            assertTrue(launchers.launcherFor(language).isPresent(), language + " has a launch plan");
        }
        assertTrue(launchers.launcherFor("cobol").isEmpty(), "an unknown language has no launch plan");
    }

    @Test
    @DisplayName("java-transition and go-transition use their own Java and Go launch plans")
    void transitionLanguagesUseTheirOwnJavaAndGoPlans(@TempDir Path buildDir) {
        LauncherFactory launchers = launchers(buildDir);
        assertInstanceOf(JavaLaunchPlan.class, launchers.launcherFor("java-transition").orElseThrow());
        assertInstanceOf(GoLaunchPlan.class, launchers.launcherFor("go-transition").orElseThrow());
        assertNotSame(launchers.launcherFor("java").orElseThrow(),
            launchers.launcherFor("java-transition").orElseThrow(),
            "java-transition builds in its own work directory");
        assertNotSame(launchers.launcherFor("go").orElseThrow(),
            launchers.launcherFor("go-transition").orElseThrow(),
            "go-transition builds in its own work directory");
    }
}
