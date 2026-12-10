package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.function.Executable;
import org.opentest4j.AssertionFailedError;

/**
 * Checks that a library call fails without crashing.
 *
 * <p>A server can report that its library threw something that is not one of the library's own
 * errors, such as a NullPointerException. That is a crash, and a test that expects the call to fail
 * must not accept it. For example, for the MPL:
 *
 * <pre>{@code
 * MPLClientError error = CrashCheck.assertFails(MPLClientError.class, LibraryCrash.class, call);
 * }</pre>
 *
 * <p>This does not check what kind of error the library raised. Servers that never report a crash
 * are not affected.
 */
public final class CrashCheck {

    private CrashCheck() {
    }

    /**
     * Run {@code call}, and return the {@code errorType} error it throws.
     * Fails the test when it throws {@code crashType}, or when it does not throw {@code errorType}.
     */
    public static <T extends Throwable> T assertFails(
            Class<T> errorType, Class<? extends Throwable> crashType, Executable call) {
        Throwable thrown;
        try {
            call.execute();
            thrown = null;
        } catch (Throwable e) {
            thrown = e;
        }
        if (crashType.isInstance(thrown)) {
            throw new AssertionFailedError("the library crashed instead of failing: " + thrown.getMessage(), thrown);
        }
        Throwable result = thrown;
        return assertThrows(errorType, () -> {
            if (result != null) {
                throw result;
            }
        });
    }
}
