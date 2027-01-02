package aws.cryptography.testserver.tests;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.extension.BeforeEachCallback;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.TestWatcher;
import software.amazon.smithy.java.client.core.interceptors.ClientInterceptor;
import software.amazon.smithy.java.client.core.interceptors.InputHook;
import software.amazon.smithy.java.core.schema.SerializableShape;
import software.amazon.smithy.java.core.schema.SerializableStruct;
import software.amazon.smithy.java.core.serde.document.Document;

/**
 * Writes each test's calls to its language servers and fake services to a JSON file, for the dashboard's run pages.
 * {@code test-server-common/tests-support/TEST-RUNS.md} describes the format.
 *
 * <p>Three parts work together:
 * <ul>
 *   <li>This class is a JUnit extension that every test gets: each SDK's tests build turns on JUnit's extension
 *       autodetection, which finds it through {@code META-INF/services}. Before a test it marks the test as running
 *       on its thread, and after the test it writes the test's file.</li>
 *   <li>{@link #interceptor(URI)} goes on each SDK's test client. It adds each server call to the test that made it.</li>
 *   <li>A fake service, like the MPL tests' MockKms, takes {@link #current()} when a test makes it,
 *       and adds each request it answers with {@link Run#service}.</li>
 * </ul>
 *
 * <p>Recording never changes or fails a test: a recording error is dropped. Nothing is recorded or written
 * unless the {@value #DIR_PROPERTY} system property names the folder.
 */
public final class TestRunLog implements BeforeEachCallback, TestWatcher {

    public static final String DIR_PROPERTY = "testserver.testRuns";
    /**
     * How many passing runs of each test class to write on each server, or 0 for all of them.
     * The ESDK's tests run thousands of times each, so its build keeps a few.
     */
    public static final String KEEP_PROPERTY = "testserver.testRuns.keepPassing";
    /** The file format's version, which a reader checks. */
    public static final int SCHEMA = 1;
    /** A blob keeps this many bytes, its size and its hash. */
    static final int BLOB_BYTES = 64 * 1024;
    /** Failing runs of each test class written on each server, so a server that fails everything stays small. */
    static final int KEEP_FAILING = 200;

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern INVOCATION = Pattern.compile("#(\\d+)]$");

    // The test running on this thread. A thread that the test starts, like a stateful test's parallel calls, inherits it.
    private static final InheritableThreadLocal<Run> CURRENT = new InheritableThreadLocal<>();
    private static final Set<Run> RUNNING = ConcurrentHashMap.newKeySet();
    private static final Map<String, AtomicInteger> KEPT = new ConcurrentHashMap<>();

    /** JUnit makes one through {@code META-INF/services}. */
    public TestRunLog() {
    }

    /** One test invocation and the calls it made, in the order they started. */
    public static final class Run {
        final String testClass;
        final String declaringClass;
        final String method;
        final String displayName;
        final String uniqueId;
        final long startNanos = System.nanoTime();
        private final List<Map<String, Object>> calls = new ArrayList<>();

        Run(String testClass, String declaringClass, String method, String displayName, String uniqueId) {
            this.testClass = testClass;
            this.declaringClass = declaringClass;
            this.method = method;
            this.displayName = displayName;
            this.uniqueId = uniqueId;
        }

        /**
         * A request that a fake service answered: its operation, the request and reply as Jackson or plain values,
         * and whether the reply is an error. {@code party} names the service, like "MockKms".
         */
        public void service(String party, String operation, Object request, Object reply, boolean failed, long startNanos) {
            try {
                Map<String, Object> call = new LinkedHashMap<>();
                call.put("kind", "service");
                call.put("party", party);
                call.put("op", operation);
                call.put("start", ms(startNanos - this.startNanos));
                call.put("end", ms(System.nanoTime() - this.startNanos));
                call.put("request", cutStrings(JSON.convertValue(request, Object.class)));
                call.put(failed ? "error" : "output", cutStrings(JSON.convertValue(reply, Object.class)));
                add(call);
            } catch (RuntimeException ignored) {
                // Recording never fails a test.
            }
        }

        synchronized void add(Map<String, Object> call) {
            calls.add(call);
        }

        synchronized List<Map<String, Object>> calls() {
            return new ArrayList<>(calls);
        }
    }

    /**
     * The test running on this thread, or on the thread that started this one, or null.
     * A JUnit dynamic test, like the ESDK's vector tests, gets no callbacks, so its calls go nowhere.
     */
    public static Run current() {
        Run run = CURRENT.get();
        return run != null && RUNNING.contains(run) ? run : null;
    }

    /** A client interceptor that adds each call to {@code endpoint} to the test that makes it. */
    public static ClientInterceptor interceptor(URI endpoint) {
        return new Interceptor(labelOf(endpoint));
    }

    /** The server's label, like "java-v1", from the targets the run declares, or the endpoint when none matches. */
    private static String labelOf(URI endpoint) {
        try {
            for (LanguageServerTarget t : LanguageServerRegistry.shared().allTargets()) {
                if (t.endpoint().equals(endpoint)) {
                    return t.label();
                }
            }
        } catch (RuntimeException ignored) {
            // A run with no targets declared, like a unit test's stand-in client.
        }
        return endpoint.getHost() + "-" + endpoint.getPort();
    }

    private static final class Interceptor implements ClientInterceptor {
        private final String label;

        Interceptor(String label) {
            this.label = label;
        }

        @Override
        public boolean interceptCalls() {
            return true;
        }

        @Override
        public <I extends SerializableStruct, O extends SerializableStruct> O interceptCall(
                InputHook<I, O> hook, NextCall<I, O> next) {
            Run run = enabled() ? current() : null;
            if (run == null) {
                return next.invoke(hook);
            }
            Map<String, Object> call = null;
            try {
                call = started(run, label, hook.operation().schema().id().getName(), hook.input());
            } catch (RuntimeException ignored) {
                // Recording never fails a test.
            }
            try {
                O output = next.invoke(hook);
                ended(run, call, output, null);
                return output;
            } catch (RuntimeException e) {
                ended(run, call, null, e);
                throw e;
            }
        }
    }

    /** Adds a server call to {@code run} as it starts, and returns it, so {@link #ended} fills in what came back. */
    static Map<String, Object> started(Run run, String server, String operation, SerializableShape input) {
        Map<String, Object> call = new LinkedHashMap<>();
        call.put("kind", "server");
        call.put("party", server);
        call.put("op", operation);
        call.put("start", ms(System.nanoTime() - run.startNanos));
        // The test method's own line, past the test class's helpers it calls through, else the innermost line of the test class.
        StackWalker.getInstance().walk(frames -> {
            List<StackWalker.StackFrame> mine = frames.filter(f -> inTest(f.getClassName(), run)).toList();
            return mine.stream().filter(f -> f.getMethodName().equals(run.method) || f.getMethodName().startsWith("lambda$" + run.method + "$"))
                .findFirst().or(() -> mine.stream().findFirst());
        }).ifPresent(f -> {
                call.put("file", f.getFileName());
                call.put("line", f.getLineNumber());
            });
        call.put("input", input == null ? null : json(Document.of(input)));
        run.add(call);
        return call;
    }

    /** Fills in what a call returned or threw. A call that {@link #started} couldn't record is left out. */
    static void ended(Run run, Map<String, Object> call, SerializableShape output, RuntimeException error) {
        if (call == null) {
            return;
        }
        try {
            Map<String, Object> filled = new LinkedHashMap<>();
            filled.put("end", ms(System.nanoTime() - run.startNanos));
            if (error != null) {
                Map<String, Object> e = new LinkedHashMap<>();
                e.put("type", error.getClass().getSimpleName());
                e.put("message", cut(String.valueOf(error.getMessage()), 2000));
                if (error instanceof SerializableShape shape) {
                    e.put("fields", json(Document.of(shape)));
                }
                filled.put("error", e);
            } else {
                filled.put("output", output == null ? null : json(Document.of(output)));
            }
            synchronized (run) {
                call.putAll(filled);
            }
        } catch (RuntimeException ignored) {
            // Recording never fails a test.
        }
    }

    // A frame of the test's own code: its class, the class that declares its method, or a lambda or class inside them.
    private static boolean inTest(String className, Run run) {
        return className.equals(run.testClass) || className.startsWith(run.testClass + "$")
            || className.equals(run.declaringClass) || className.startsWith(run.declaringClass + "$");
    }

    private static boolean enabled() {
        String dir = System.getProperty(DIR_PROPERTY);
        return dir != null && !dir.isBlank();
    }

    @Override
    public void beforeEach(ExtensionContext context) {
        if (!enabled()) {
            return;
        }
        Run run = new Run(context.getRequiredTestClass().getName(),
            context.getRequiredTestMethod().getDeclaringClass().getName(),
            context.getRequiredTestMethod().getName(), context.getDisplayName(), context.getUniqueId());
        begin(run);
    }

    /** Marks {@code run} as the test running on this thread. */
    static void begin(Run run) {
        CURRENT.set(run);
        RUNNING.add(run);
    }

    /** Marks {@code run} as ended. */
    static void end(Run run) {
        CURRENT.remove();
        RUNNING.remove(run);
    }

    @Override
    public void testSuccessful(ExtensionContext context) {
        finish(context, "passed", null);
    }

    @Override
    public void testAborted(ExtensionContext context, Throwable cause) {
        finish(context, "skipped", cause);
    }

    @Override
    public void testFailed(ExtensionContext context, Throwable cause) {
        finish(context, "failed", cause);
    }

    private static void finish(ExtensionContext context, String result, Throwable cause) {
        Run run = CURRENT.get();
        if (run == null || !run.uniqueId.equals(context.getUniqueId())) {
            return;
        }
        end(run);
        try {
            write(run, result, cause);
        } catch (Exception ignored) {
            // Recording never fails a test.
        }
    }

    /** Writes a run's file, and returns it, or null when the run made no server call or its class has enough kept. */
    static Path write(Run run, String result, Throwable cause) throws java.io.IOException {
        List<Map<String, Object>> calls = run.calls();
        Set<String> servers = new LinkedHashSet<>();
        for (Map<String, Object> c : calls) {
            if ("server".equals(c.get("kind"))) {
                servers.add(String.valueOf(c.get("party")));
            }
        }
        if (servers.isEmpty()) {
            return null;
        }
        String folder = String.join("+", servers), shortClass = run.testClass.substring(run.testClass.lastIndexOf('.') + 1);
        boolean failed = "failed".equals(result);
        int limit = failed ? KEEP_FAILING : Integer.getInteger(KEEP_PROPERTY, 0);
        if (limit > 0 && KEPT.computeIfAbsent(folder + "|" + shortClass + "|" + failed, k -> new AtomicInteger()).incrementAndGet() > limit) {
            return null;
        }
        Matcher n = INVOCATION.matcher(run.uniqueId);
        Path file = Path.of(System.getProperty(DIR_PROPERTY), folder,
            shortClass + "." + run.method + "." + (n.find() ? n.group(1) : "1") + ".json");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schema", SCHEMA);
        out.put("testClass", run.testClass);
        out.put("test", run.method);
        out.put("displayName", run.displayName);
        out.put("uniqueId", run.uniqueId);
        out.put("servers", List.copyOf(servers));
        out.put("result", result);
        if (cause != null) {
            out.put("message", cut(cause.getClass().getSimpleName() + ": " + cause.getMessage(), 2000));
        }
        out.put("calls", calls);
        Files.createDirectories(file.getParent());
        synchronized (run) {
            JSON.writeValue(file.toFile(), out);
        }
        return file;
    }

    /** A Smithy value as JSON: structures and unions as objects of their set members, blobs by {@link #blob}. */
    static Object json(Document d) {
        if (d == null) {
            return null;
        }
        switch (d.type()) {
            case BLOB:
                return blob(d.asBlob());
            case STRING:
            case ENUM:
                return d.asString();
            case BOOLEAN:
                return d.asBoolean();
            case BYTE:
            case SHORT:
            case INTEGER:
            case INT_ENUM:
            case LONG:
            case FLOAT:
            case DOUBLE:
            case BIG_DECIMAL:
            case BIG_INTEGER:
                return d.asNumber();
            case TIMESTAMP:
                return d.asTimestamp().toString();
            case LIST:
            case SET: {
                List<Object> out = new ArrayList<>();
                for (Document x : d.asList()) {
                    out.add(json(x));
                }
                return out;
            }
            case MAP: {
                Map<String, Object> out = new LinkedHashMap<>();
                d.asStringMap().forEach((k, v) -> out.put(k, json(v)));
                return out;
            }
            case STRUCTURE:
            case UNION: {
                Map<String, Object> out = new LinkedHashMap<>();
                for (String name : d.getMemberNames()) {
                    Document member = d.getMember(name);
                    if (member != null) {
                        out.put(name, json(member));
                    }
                }
                return out;
            }
            default:
                return String.valueOf(d.asObject());
        }
    }

    /** A blob as {@code {base64, size, sha256}}: its first {@value #BLOB_BYTES} bytes, its full size and the SHA-256 of all of it. */
    static Map<String, Object> blob(ByteBuffer buffer) {
        ByteBuffer b = buffer.duplicate();
        byte[] all = new byte[b.remaining()];
        b.get(all);
        byte[] kept = all.length > BLOB_BYTES ? java.util.Arrays.copyOf(all, BLOB_BYTES) : all;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("base64", Base64.getEncoder().encodeToString(kept));
        out.put("size", all.length);
        out.put("sha256", sha256(all));
        return out;
    }

    // A fake service's request or reply holds base64 text, not blobs, so its long strings are cut instead.
    private static Object cutStrings(Object v) {
        if (v instanceof String s) {
            return cut(s, BLOB_BYTES);
        }
        if (v instanceof Map<?, ?> m) {
            Map<String, Object> out = new LinkedHashMap<>();
            m.forEach((k, x) -> out.put(String.valueOf(k), cutStrings(x)));
            return out;
        }
        if (v instanceof List<?> l) {
            return l.stream().map(TestRunLog::cutStrings).toList();
        }
        return v;
    }

    private static String cut(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max) + "...";
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static double ms(long nanos) {
        return Math.round(nanos / 10_000.0) / 100.0;
    }
}
