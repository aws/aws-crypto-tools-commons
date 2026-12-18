package aws.cryptography.mpl.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/**
 * The saved maps of each cache model's cells, under src/test/resources/{@value CmcCells#MAP_DIR}, match what
 * {@link CmcCells#map} makes from the models today.
 *
 * <p>After a change to a model, write the maps again with
 * {@code ./gradlew test --tests '*TransitionMapTest' -Dtestserver.writeTransitionMaps=src/test/resources/transition-maps}.
 */
class TransitionMapTest {

    static final ObjectMapper JSON = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);
    static final String WRITE_PROPERTY = "testserver.writeTransitionMaps";

    /** The saved map of {@code kind}, as JSON. */
    static Map<String, Object> saved(CmcCells.Kind kind) {
        String name = "/" + CmcCells.MAP_DIR + "/" + kind.component + ".json";
        try (InputStream in = TransitionMapTest.class.getResourceAsStream(name)) {
            if (in == null) {
                throw new IllegalStateException("no saved map " + name + "; write it with -D" + WRITE_PROPERTY);
            }
            return JSON.readValue(in, new TypeReference<>() { });
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @ParameterizedTest(name = "the saved map of {0} is current")
    @EnumSource(CmcCells.Kind.class)
    void savedMapIsCurrent(CmcCells.Kind kind) throws IOException {
        Map<String, Object> now = JSON.readValue(JSON.writeValueAsString(CmcCells.mapJson(kind)), new TypeReference<>() { });
        String dir = System.getProperty(WRITE_PROPERTY);
        if (dir != null && !dir.isBlank()) {
            Path file = Path.of(dir, kind.component + ".json");
            Files.createDirectories(file.getParent());
            Files.writeString(file, JSON.writeValueAsString(now) + "\n");
            return;
        }
        assertEquals(now, saved(kind), "the saved map of " + kind.component + " is out of date; write it again with -D"
            + WRITE_PROPERTY + "=src/test/resources/" + CmcCells.MAP_DIR);
    }

    @Test
    void theStormTrackingMapReachesTheCellsTheRandomRunsNeverDid() {
        List<String> ids = CmcCells.map(CmcCells.Kind.STORM_TRACKING).stream().flatMap(c -> c.rules().stream()).toList();
        for (String rule : List.of("storm-miss-interval-passed", "storm-in-flight-ttl", "storm-hit-fan-out-full",
                "storm-miss-before-grace-period", "storm-miss-no-entry-interval-passed")) {
            assertTrue(ids.contains(rule), "no cell fires " + rule);
        }
        List<String> local = CmcCells.map(CmcCells.Kind.SINGLE_THREADED).stream().flatMap(c -> c.rules().stream()).toList();
        assertTrue(local.contains("miss-evicted"), "no cell fires miss-evicted");
    }

    @Test
    void everyCellIsDistinctAndEveryPathIsShort() {
        for (CmcCells.Kind kind : CmcCells.Kind.values()) {
            List<CmcCells.Cell> cells = CmcCells.map(kind);
            assertEquals(cells.size(), cells.stream().map(CmcCells.Cell::id).distinct().count());
            assertFalse(cells.isEmpty());
            cells.forEach(c -> assertTrue(c.path().size() <= CmcCells.MAX_DEPTH, c.id()));
        }
    }
}
