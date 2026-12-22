package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.tests.CheckerTest.Op;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** Stateful against CheckerTest's register: a write sets the value, a read returns it. */
class StatefulTest {

    @Test
    void eachRunSendsItsCallsToANewTarget() {
        AtomicInteger made = new AtomicInteger();
        List<Integer> targets = new ArrayList<>();
        Driver driver = new Driver(7, 2, true, TestClock.start());
        Stateful.of(driver, made::incrementAndGet, CheckerTest.REGISTER)
            .sending((run, target) -> {
                targets.add(target);
                return run.run(1, (wave, calls, random) -> List.of(Op.read()), op -> 0, wave -> { });
            })
            .oneAtATimeThenParallel();
        assertEquals(List.of(1, 2), targets);
    }

    @Test
    void resultsThatMatchNoOrderOfTheModelFail() {
        Driver driver = new Driver(7, 2, true, TestClock.start());
        AssertionError error = assertThrows(AssertionError.class, () ->
            Stateful.of(driver, () -> null, CheckerTest.REGISTER)
                .sending((run, target) -> run.run(1, (wave, calls, random) -> List.of(Op.read()), op -> 5, wave -> { }))
                .oneAtATimeThenParallel());
        assertTrue(error.getMessage().startsWith("STATE BUG"), error.getMessage());
    }
}
