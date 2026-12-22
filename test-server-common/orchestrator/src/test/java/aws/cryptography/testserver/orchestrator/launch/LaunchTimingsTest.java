package aws.cryptography.testserver.orchestrator.launch;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LaunchTimingsTest {

    @AfterEach
    void forget() {
        LaunchTimings.clear();
    }

    @Test
    void writesEveryTimingAsJsonInTheOrderRecorded(@TempDir Path dir) throws Exception {
        LaunchTimings.clear();
        Instant now = Instant.now();
        LaunchTimings.log("java", "TOTAL build + launch", now);
        LaunchTimings.log("rust", "server start (spawn to TCP ready)", now);
        Path target = dir.resolve(LaunchTimings.DEFAULT_JSON_OUTPUT);

        LaunchTimings.writeJson(target);

        String json = Files.readString(target).trim();
        assertTrue(json.matches("\\{\"timings\":\\[\\{\"language\":\"java\",\"step\":\"TOTAL build \\+ launch\","
            + "\"seconds\":\\d+\\.\\d\\},\\{\"language\":\"rust\",\"step\":\"server start \\(spawn to TCP ready\\)\","
            + "\"seconds\":\\d+\\.\\d\\}\\]\\}"), json);
    }

    @Test
    void quotesAStepNameThatHasQuotes() {
        LaunchTimings.clear();
        LaunchTimings.log("go", "run \"make\"", Instant.now());
        assertTrue(LaunchTimings.toJson().contains("\"step\":\"run \\\"make\\\"\""), LaunchTimings.toJson());
    }

    @Test
    void noTimingsIsAnEmptyList() {
        LaunchTimings.clear();
        assertEquals("{\"timings\":[]}", LaunchTimings.toJson());
    }
}
