package aws.cryptography.testserver.orchestrator.launch;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BuildStampsTest {

    @Test
    @DisplayName("a binary built for a plain run is built again for a coverage run, and back")
    void eachKindOfBuildClearsTheOther(@TempDir Path server) throws Exception {
        Path binary = Files.writeString(server.resolve("server"), "binary");
        List<Path> outputs = List.of(binary);

        BuildStamps.of(server, "mpl", false).write("rust", "abc", false);
        assertTrue(BuildStamps.of(server, "mpl", false).current().upToDate("abc", false, outputs));
        assertFalse(BuildStamps.of(server, "mpl", true).current().upToDate("abc", false, outputs));

        BuildStamps.of(server, "mpl", true).write("rust", "abc", false);
        assertTrue(BuildStamps.of(server, "mpl", true).current().upToDate("abc", false, outputs));
        assertFalse(BuildStamps.of(server, "mpl", false).current().upToDate("abc", false, outputs));
    }

    @Test
    @DisplayName("a coverage build keeps the stamp name CI caches with its prebuilt servers")
    void coverageBuildKeepsTheCachedStampName(@TempDir Path server) throws Exception {
        BuildStamps.of(server, "mpl", true).write("rust", "abc", false);
        assertTrue(Files.isRegularFile(server.resolve(".mpl-build-stamp")));
    }
}
