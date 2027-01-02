package aws.cryptography.testserver.tests;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicLong;
import software.amazon.smithy.java.client.core.interceptors.ClientInterceptor;
import software.amazon.smithy.java.client.core.interceptors.RequestHook;
import software.amazon.smithy.java.http.api.HttpRequest;

/**
 * The time that a test tells each language server it is.
 *
 * <p>Each test gets its own clock.
 * It starts at the real time and moves only when the test calls {@link #advance}.
 * The test client sends its value as the {@value #HEADER} header, in epoch milliseconds, on every request.
 * A server that follows the header stores it and gives its library a clock that reads it back,
 * so a test can move time past a cache entry's expiry without sleeping.
 * A server that does not follow it reads the real clock.
 *
 * <p>A request takes its time from the clock bound to the thread that sends it ({@link #bind}),
 * or the real time when no clock is bound.
 * A server holds one time for every test, so a test whose checks depend on the server's time must not run
 * beside other tests: put {@code @Isolated} on its class.
 */
public final class TestClock {

    /** The request header that carries the time. */
    public static final String HEADER = "Test-Server-Now";

    private static final ThreadLocal<TestClock> BOUND = new ThreadLocal<>();

    private final AtomicLong epochMillis;

    private TestClock(long epochMillis) {
        this.epochMillis = new AtomicLong(epochMillis);
    }

    /** A new clock at the real time. */
    public static TestClock start() {
        return new TestClock(System.currentTimeMillis());
    }

    /** The clock's time, in epoch milliseconds. */
    public long millis() {
        return epochMillis.get();
    }

    /** The clock's time. */
    public Instant now() {
        return Instant.ofEpochMilli(millis());
    }

    /** Move the clock forward by {@code duration}, which must not be negative. */
    public void advance(Duration duration) {
        if (duration.isNegative()) {
            throw new IllegalArgumentException("a test clock only moves forward, not by " + duration);
        }
        epochMillis.addAndGet(duration.toMillis());
    }

    /**
     * Send this clock's time on every request from the current thread until the binding is closed.
     * Closing it restores the clock that was bound before.
     */
    public Binding bind() {
        TestClock previous = BOUND.get();
        BOUND.set(this);
        return () -> {
            if (previous == null) {
                BOUND.remove();
            } else {
                BOUND.set(previous);
            }
        };
    }

    /** The time a request from the current thread carries: the bound clock's, or the real time. */
    public static long requestMillis() {
        TestClock bound = BOUND.get();
        return bound == null ? System.currentTimeMillis() : bound.millis();
    }

    /** A test client interceptor that adds the {@value #HEADER} header to every request. */
    public static ClientInterceptor interceptor() {
        return HeaderInterceptor.INSTANCE;
    }

    /** A copy of {@code request} with the {@value #HEADER} header of the current thread's time. */
    static HttpRequest withHeader(HttpRequest request) {
        return request.toModifiableCopy().setHeader(HEADER, Long.toString(requestMillis()));
    }

    /** Ends a {@link #bind()}. */
    @FunctionalInterface
    public interface Binding extends AutoCloseable {
        @Override
        void close();
    }

    private static final class HeaderInterceptor implements ClientInterceptor {
        static final HeaderInterceptor INSTANCE = new HeaderInterceptor();

        @Override
        public <RequestT> RequestT modifyBeforeTransmit(RequestHook<?, ?, RequestT> hook) {
            RequestT request = hook.request();
            if (!(request instanceof HttpRequest http)) {
                return request;
            }
            return hook.asRequestType(withHeader(http));
        }
    }
}
