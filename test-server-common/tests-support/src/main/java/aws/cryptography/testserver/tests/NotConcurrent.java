package aws.cryptography.testserver.tests;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * A stateful test whose calls must never overlap, such as one on a cache that is not safe to share between threads.
 * Its {@link Driver} sends each wave's calls one at a time, so only the one-at-a-time run happens.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface NotConcurrent {
    /** Why the calls must not overlap, such as the spec line that says the component is not thread safe. */
    String reason();
}
