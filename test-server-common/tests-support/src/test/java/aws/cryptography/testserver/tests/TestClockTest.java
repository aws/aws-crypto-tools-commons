package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import software.amazon.smithy.java.http.api.HttpRequest;

class TestClockTest {

    @Test
    void startsAtTheRealTimeAndMovesOnlyWhenAdvanced() throws InterruptedException {
        long before = System.currentTimeMillis();
        TestClock clock = TestClock.start();
        long started = clock.millis();
        assertTrue(before <= started && started <= System.currentTimeMillis());
        Thread.sleep(5);
        assertEquals(started, clock.millis());
        clock.advance(Duration.ofSeconds(90));
        assertEquals(started + 90_000, clock.millis());
    }

    @Test
    void neverMovesBackwards() {
        TestClock clock = TestClock.start();
        assertThrows(IllegalArgumentException.class, () -> clock.advance(Duration.ofMillis(-1)));
    }

    @Test
    void requestCarriesTheBoundClockUntilTheBindingCloses() {
        TestClock outer = TestClock.start();
        outer.advance(Duration.ofDays(1));
        TestClock inner = TestClock.start();
        inner.advance(Duration.ofDays(2));
        try (TestClock.Binding o = outer.bind()) {
            assertEquals(outer.millis(), TestClock.requestMillis());
            try (TestClock.Binding i = inner.bind()) {
                assertEquals(inner.millis(), TestClock.requestMillis());
            }
            assertEquals(outer.millis(), TestClock.requestMillis());
        }
        // No clock bound: the real time, a day or more before either test clock.
        assertTrue(TestClock.requestMillis() < outer.millis());
    }

    @Test
    void interceptorAddsTheHeader() {
        TestClock clock = TestClock.start();
        clock.advance(Duration.ofMinutes(5));
        HttpRequest request = HttpRequest.create().setMethod("POST").setUri(java.net.URI.create("http://localhost/"));
        try (TestClock.Binding binding = clock.bind()) {
            HttpRequest sent = TestClock.withHeader(request);
            assertEquals(Long.toString(clock.millis()), sent.headers().firstValue(TestClock.HEADER));
        }
    }
}
