package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;
import org.opentest4j.AssertionFailedError;

class CrashCheckTest {

    static final class LibraryError extends RuntimeException {
    }

    static final class Crash extends RuntimeException {
        Crash(String message) {
            super(message);
        }
    }

    @Test
    void returnsTheLibraryError() {
        LibraryError error = new LibraryError();

        assertSame(error, CrashCheck.assertFails(LibraryError.class, Crash.class, () -> {
            throw error;
        }));
    }

    @Test
    void failsOnACrash() {
        AssertionFailedError failure = assertThrows(AssertionFailedError.class, () ->
            CrashCheck.assertFails(LibraryError.class, Crash.class, () -> {
                throw new Crash("java.lang.NullPointerException");
            }));

        assertEquals("the library crashed instead of failing: java.lang.NullPointerException", failure.getMessage());
    }

    @Test
    void failsWhenNothingIsThrown() {
        assertThrows(AssertionFailedError.class, () ->
            CrashCheck.assertFails(LibraryError.class, Crash.class, () -> { }));
    }
}
