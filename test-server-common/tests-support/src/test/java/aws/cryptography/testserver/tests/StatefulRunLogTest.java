package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Checker.Rule;
import aws.cryptography.testserver.tests.Driver.Event;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The run files that the dashboard's Stateful runs page reads. */
class StatefulRunLogTest {

    /** A write of {@code value}, or a read when {@code value} is null. */
    record Op(Integer value) {
    }

    /** The register's state: the value, and how many writes made it. */
    record Register(int value, int writes) {
    }

    static final Rule WRITE = Rule.allowed("write", "a write sets the value", "spec/register.md#write",
        "A write MUST set the value.");
    static final Rule READ = Rule.allowed("read", "a read returns the value", "", "");
    static final Rule WRONG_READ = Rule.broken("wrong-read", "a read returns another value", "", "");

    static final Model<Register, Op, Integer> REGISTER = new RegisterModel();

    static final class RegisterModel implements Model<Register, Op, Integer> {
        @Override
        public Register initial() {
            return new Register(0, 0);
        }

        @Override
        public List<Register> next(Register state, Event<Op, Integer> event) {
            if (event.operation().value() != null) {
                return List.of(new Register(event.operation().value(), state.writes() + 1));
            }
            return event.result() == state.value() ? List.of(state) : List.of();
        }

        @Override
        public Rule rule(Register before, Event<Op, Integer> event, Register after) {
            return event.operation().value() != null ? WRITE : after != null ? READ : WRONG_READ;
        }

        @Override
        public List<Rule> rules() {
            return List.of(WRITE, READ, WRONG_READ);
        }
    }

    private static Driver driver(boolean parallel) throws NoSuchMethodException {
        LanguageServerTarget target = new LanguageServerTarget("rust", 1, "aws/aws-crypto-tools-rust",
            java.net.URI.create("http://127.0.0.1:1"));
        Driver driver = Driver.forTest(StatefulRunLogTest.class.getDeclaredMethod("aPassingRunHasEveryCallInOrder",
            Path.class), TestClock.start(), target);
        return parallel ? driver : driver.oneAtATime();
    }

    private static Checker.Verdict run(Driver driver, int read) {
        return Checker.check(REGISTER, driver.run(2,
            (wave, calls, random) -> wave == 0 ? List.of(new Op(4)) : List.of(new Op(null)),
            op -> op.value() != null ? null : read,
            wave -> driver.clock().advance(java.time.Duration.ofSeconds(1))));
    }

    @Test
    void aPassingRunHasEveryCallInOrder(@TempDir Path dir) throws Exception {
        Driver driver = driver(false);
        String name = withDir(dir, () -> StatefulRunLog.write(driver, run(driver, 4), null));
        assertEquals("StatefulRunLogTest.aPassingRunHasEveryCallInOrder.one-at-a-time.json", name);
        JsonNode json = new ObjectMapper().readTree(dir.resolve("rust-v1").resolve(name).toFile());
        assertEquals(StatefulRunLog.SCHEMA, json.get("schema").asInt());
        assertEquals("rust-v1", json.get("language").asText());
        assertEquals("Register", json.get("component").asText(), "the model's class name, without Model");
        assertTrue(json.get("passed").asBoolean());
        assertEquals(3, json.get("rules").size());
        assertEquals("A write MUST set the value.", json.get("rules").get(0).get("quote").asText());
        assertEquals(2, json.get("calls").size());
        JsonNode write = json.get("calls").get(0);
        assertEquals("0.0", write.get("id").asText());
        assertEquals(4, write.get("input").get("value").asInt());
        assertTrue(write.get("end").asDouble() >= write.get("start").asDouble());
        JsonNode read = json.get("calls").get(1);
        assertEquals("4", read.get("result").asText());
        assertEquals(1000, read.get("clock").asLong() - write.get("clock").asLong(), "the clock moved between waves");
        // The order: the write, then the read, with the state after each.
        assertEquals("0.0", json.get("order").get(0).get("call").asText());
        assertEquals("write", json.get("order").get(0).get("rule").asText());
        assertEquals(1, json.get("order").get(0).get("after").get("writes").asInt());
        assertEquals("read", json.get("order").get(1).get("rule").asText());
        assertEquals(0, json.get("initial").get("value").asInt());
        assertTrue(json.get("failure") == null);
    }

    @Test
    void aFailedRunSaysWhichWaveAndWhichRule(@TempDir Path dir) throws Exception {
        Driver driver = driver(true);
        String name = withDir(dir, () -> StatefulRunLog.write(driver, run(driver, 7), null));
        JsonNode json = new ObjectMapper().readTree(dir.resolve("rust-v1").resolve(name).toFile());
        assertFalse(json.get("passed").asBoolean());
        assertEquals("parallel", json.get("mode").asText());
        assertEquals(1, json.get("failure").get("wave").asInt());
        assertEquals("1.0", json.get("failure").get("rejected").get(0).get("call").asText());
        assertEquals("wrong-read", json.get("failure").get("rejected").get(0).get("rule").asText());
        // The order holds the waves before the failure.
        assertEquals(1, json.get("order").size());
    }

    @Test
    void aShrunkRunNamesTheRunItCameFrom(@TempDir Path dir) throws Exception {
        Driver driver = driver(false);
        String name = withDir(dir, () -> StatefulRunLog.write(driver, run(driver, 7),
            new StatefulRunLog.Shrunk("full.json", 5, 9)));
        assertTrue(name.endsWith(".one-at-a-time-shrunk.json"), name);
        JsonNode json = new ObjectMapper().readTree(dir.resolve("rust-v1").resolve(name).toFile());
        assertEquals("full.json", json.get("shrunk").get("from").asText());
        assertEquals(9, json.get("shrunk").get("callsBefore").asInt());
    }

    @Test
    void nothingIsWrittenWithoutTheDirectory() throws Exception {
        Driver driver = driver(false);
        assertNull(StatefulRunLog.write(driver, run(driver, 4), null));
    }

    @Test
    void valuesAreRecordsMapsAndListsWithoutNanoseconds() {
        record Stored(String put, long putEndNanos) {
        }
        assertEquals(Map.of("a", Map.of("put", "p")), StatefulRunLog.value(Map.of("a", new Stored("p", 5))));
        assertEquals(List.of("a", "b"), StatefulRunLog.value(java.util.Set.of("b", "a")));
        assertNull(StatefulRunLog.value(java.util.Optional.empty()));
        // A long hex value, like a message's encrypted data keys, gets a short name from its hash.
        String key = "ab".repeat(40);
        assertEquals(Map.of(StatefulRunLog.shortened(key), 1), StatefulRunLog.value(Map.of(key, 1)));
        assertTrue(StatefulRunLog.shortened(key).matches("sha256:[0-9a-f]{12}"));
        assertEquals("Entry[put=p, creationTime=1]", StatefulRunLog.shortened("Entry[put=p, creationTime=1]"));
    }

    private static String withDir(Path dir, java.util.function.Supplier<String> body) throws Exception {
        System.setProperty(StatefulRunLog.DIR_PROPERTY, dir.toString());
        try {
            return body.get();
        } finally {
            System.clearProperty(StatefulRunLog.DIR_PROPERTY);
        }
    }
}
