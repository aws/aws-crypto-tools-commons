package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.platform.engine.discovery.DiscoverySelectors.selectClass;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.lang.reflect.Proxy;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;
import software.amazon.smithy.java.client.core.interceptors.ClientInterceptor;
import software.amazon.smithy.java.client.core.interceptors.InputHook;
import software.amazon.smithy.java.context.Context;
import software.amazon.smithy.java.core.schema.ApiOperation;
import software.amazon.smithy.java.core.schema.PreludeSchemas;
import software.amazon.smithy.java.core.schema.Schema;
import software.amazon.smithy.java.core.schema.SerializableStruct;
import software.amazon.smithy.java.core.serde.ShapeSerializer;
import software.amazon.smithy.model.shapes.ShapeId;

/** The run files that the dashboard's run pages read, made through a stand-in client call. */
class TestRunLogTest {

    static final Schema MESSAGE = Schema.structureBuilder(ShapeId.from("test#Message"))
        .putMember("bytes", PreludeSchemas.BLOB)
        .putMember("name", PreludeSchemas.STRING)
        .build();

    /** A stand-in for a generated input or output shape: some bytes and a name. */
    record Message(byte[] bytes, String name) implements SerializableStruct {
        @Override
        public Schema schema() {
            return MESSAGE;
        }

        @Override
        public void serializeMembers(ShapeSerializer serializer) {
            serializer.writeBlob(MESSAGE.member("bytes"), bytes);
            serializer.writeString(MESSAGE.member("name"), name);
        }

        @Override
        public <T> T getMemberValue(Schema member) {
            throw new UnsupportedOperationException();
        }
    }

    /** A shape that can't be written, as a recording error. */
    record Broken() implements SerializableStruct {
        @Override
        public Schema schema() {
            return MESSAGE;
        }

        @Override
        public void serializeMembers(ShapeSerializer serializer) {
            throw new IllegalStateException("cannot write");
        }

        @Override
        public <T> T getMemberValue(Schema member) {
            throw new UnsupportedOperationException();
        }
    }

    @SuppressWarnings("unchecked")
    static <I extends SerializableStruct> InputHook<I, Message> hook(I input) {
        Schema schema = Schema.createOperation(ShapeId.from("test#EncryptMessage"));
        ApiOperation<I, Message> operation = (ApiOperation<I, Message>) Proxy.newProxyInstance(
            ApiOperation.class.getClassLoader(), new Class<?>[] {ApiOperation.class},
            (proxy, method, args) -> method.getName().equals("schema") ? schema : null);
        return new InputHook<>(operation, Context.create(), input);
    }

    static final ClientInterceptor CLIENT = TestRunLog.interceptor(URI.create("http://127.0.0.1:1"));
    static final ObjectMapper JSON = new ObjectMapper();

    @AfterEach
    void clear() {
        System.clearProperty(TestRunLog.DIR_PROPERTY);
    }

    private static TestRunLog.Run started(Path dir, String method) {
        System.setProperty(TestRunLog.DIR_PROPERTY, dir.toString());
        TestRunLog.Run run = new TestRunLog.Run(TestRunLogTest.class.getName(), TestRunLogTest.class.getName(),
            method, method + "() java-v1", "[engine:junit-jupiter]/[method:" + method + "()]");
        TestRunLog.begin(run);
        return run;
    }

    @Test
    void recordsEachCallsInputOutputErrorAndLine(@TempDir Path dir) throws Exception {
        TestRunLog.Run run = started(dir, "recordsEachCallsInputOutputErrorAndLine");
        Message out = new Message("ciphertext".getBytes(StandardCharsets.UTF_8), "out");
        // The line is the test method's, not that of the helper it calls through.
        int line = new Throwable().getStackTrace()[0].getLineNumber() + 1;
        assertSame(out, send(new Message("hello".getBytes(StandardCharsets.UTF_8), "in"), out));
        RuntimeException thrown = new IllegalArgumentException("wrong key");
        assertSame(thrown, assertThrows(RuntimeException.class, () -> CLIENT.interceptCall(hook(new Message(new byte[0], "in")), h -> {
            throw thrown;
        })));
        TestRunLog.end(run);
        JsonNode file = JSON.readTree(TestRunLog.write(run, "passed", null).toFile());

        assertEquals("127.0.0.1-1", file.get("servers").get(0).asText());
        JsonNode first = file.get("calls").get(0), second = file.get("calls").get(1);
        assertEquals("EncryptMessage", first.get("op").asText());
        assertEquals("aGVsbG8=", first.get("input").get("bytes").get("base64").asText());
        assertEquals("out", first.get("output").get("name").asText());
        assertEquals(line, first.get("line").asInt());
        assertEquals("TestRunLogTest.java", first.get("file").asText());
        assertEquals("IllegalArgumentException", second.get("error").get("type").asText());
        assertEquals("wrong key", second.get("error").get("message").asText());
        assertFalse(second.has("output"));
    }

    private static Message send(Message in, Message out) {
        return CLIENT.interceptCall(hook(in), h -> out);
    }

    @Test
    void aRecordingErrorDoesNotFailTheCall(@TempDir Path dir) {
        TestRunLog.Run run = started(dir, "aRecordingErrorDoesNotFailTheCall");
        Message out = new Message(new byte[0], "out");
        assertSame(out, CLIENT.interceptCall(hook(new Broken()), h -> out));
        TestRunLog.end(run);
        assertEquals(List.of(), run.calls());
    }

    @Test
    void aFakeServicesRequestGoesBetweenTheServerCallsAroundIt(@TempDir Path dir) throws Exception {
        TestRunLog.Run run = started(dir, "aFakeServicesRequestGoesBetweenTheServerCallsAroundIt");
        Message out = new Message(new byte[0], "out");
        CLIENT.interceptCall(hook(out), h -> {
            run.service("MockKms", "Decrypt", Map.of("KeyId", "arn:k"), Map.of("__type", "NotFoundException"), true, System.nanoTime());
            return out;
        });
        TestRunLog.end(run);
        JsonNode calls = JSON.readTree(TestRunLog.write(run, "passed", null).toFile()).get("calls");
        assertEquals(List.of("server EncryptMessage", "service Decrypt"),
            List.of(calls.get(0).get("kind").asText() + " " + calls.get(0).get("op").asText(), calls.get(1).get("kind").asText() + " " + calls.get(1).get("op").asText()));
        JsonNode kms = calls.get(1);
        assertEquals("arn:k", kms.get("request").get("KeyId").asText());
        assertEquals("NotFoundException", kms.get("error").get("__type").asText());
        // It started after the server call it is inside, and ended before it.
        assertTrue(calls.get(0).get("start").asDouble() <= kms.get("start").asDouble() && kms.get("end").asDouble() <= calls.get(0).get("end").asDouble());
    }

    @Test
    void aBlobPastTheCapKeepsItsSizeAndHash() throws Exception {
        byte[] bytes = new byte[TestRunLog.BLOB_BYTES + 10];
        bytes[bytes.length - 1] = 1;
        Map<String, Object> blob = TestRunLog.blob(ByteBuffer.wrap(bytes));
        assertEquals(TestRunLog.BLOB_BYTES, Base64.getDecoder().decode((String) blob.get("base64")).length);
        assertEquals(bytes.length, blob.get("size"));
        assertEquals(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)), blob.get("sha256"));
    }

    @Test
    void writesEachTestsFileWithItsResult(@TempDir Path dir) throws Exception {
        System.setProperty(TestRunLog.DIR_PROPERTY, dir.toString());
        LauncherFactory.create().execute(LauncherDiscoveryRequestBuilder.request()
            .selectors(selectClass(Fixture.class))
            .configurationParameter("junit.jupiter.extensions.autodetection.enabled", "true")
            .configurationParameter("junit.jupiter.execution.parallel.enabled", "true")
            .configurationParameter("junit.jupiter.execution.parallel.mode.default", "concurrent")
            .build());
        Map<String, String> results = new TreeMap<>();
        try (Stream<Path> files = Files.walk(dir)) {
            for (Path f : files.filter(Files::isRegularFile).toList()) {
                JsonNode json = JSON.readTree(f.toFile());
                results.put(f.getFileName().toString(), json.get("result").asText() + " " + json.get("calls").size());
            }
        }
        assertEquals(Map.of(
            "TestRunLogTest$Fixture.fails.1.json", "failed 1",
            "TestRunLogTest$Fixture.passes.1.json", "passed 1",
            "TestRunLogTest$Fixture.callsFromAnotherThread.1.json", "passed 1"), results);
    }

    /** Run only by the launcher above; the Gradle test task excludes the tag. */
    @Tag("test-run-log-fixture")
    static class Fixture {
        static final Message OUT = new Message(new byte[0], "out");

        @Test
        void passes() {
            CLIENT.interceptCall(hook(OUT), h -> OUT);
        }

        @Test
        void fails() {
            CLIENT.interceptCall(hook(OUT), h -> OUT);
            throw new AssertionError("fails on purpose");
        }

        @Test
        void callsFromAnotherThread() throws Exception {
            Thread thread = new Thread(() -> CLIENT.interceptCall(hook(OUT), h -> OUT));
            thread.start();
            thread.join();
        }

        @Test
        void makesNoCall() {
        }
    }
}
