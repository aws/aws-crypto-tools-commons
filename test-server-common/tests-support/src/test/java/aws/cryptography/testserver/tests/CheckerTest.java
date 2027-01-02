package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Checker.Verdict;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** The checker against a register: a write sets the value, a read returns it. */
class CheckerTest {

    /** A write of {@code value}, or a read when {@code value} is null. */
    record Op(Integer value) {
        static Op write(int value) {
            return new Op(value);
        }

        static Op read() {
            return new Op(null);
        }
    }

    static final Model<Integer, Op, Integer> REGISTER = new Model<>() {
        @Override
        public Integer initial() {
            return 0;
        }

        @Override
        public List<Integer> next(Integer state, Event<Op, Integer> event) {
            if (event.operation().value() != null) {
                return List.of(event.operation().value());
            }
            return state.equals(event.result()) ? List.of(state) : List.of();
        }
    };

    /** A call that ran from {@code start} to {@code end}, in arbitrary time units. */
    static Event<Op, Integer> call(int wave, int index, Op op, Integer result, long start, long end) {
        return new Event<>(wave, index, op, result, null, start, end, start, end, 0);
    }

    @Test
    void overlappingWriteAndReadMayGoEitherWay() {
        // write 1 overlaps both reads, so one read may see 0 and the other 1.
        History<Op, Integer> history = new History<>(1, true, List.of(List.of(
            call(0, 0, Op.write(1), null, 0, 10),
            call(0, 1, Op.read(), 0, 1, 2),
            call(0, 2, Op.read(), 1, 3, 4))));
        assertTrue(Checker.check(REGISTER, history).passed());
    }

    @Test
    void readAfterWriteEndedMustSeeIt() {
        // write 1 ended before the read started, so the read must not return 0.
        History<Op, Integer> history = new History<>(1, true, List.of(List.of(
            call(0, 0, Op.write(1), null, 0, 1),
            call(0, 1, Op.read(), 0, 2, 3))));
        Verdict verdict = Checker.check(REGISTER, history);
        assertFalse(verdict.passed());
        assertTrue(verdict.failure().contains("seed=1"), verdict.failure());
    }

    @Test
    void readsThatGoBackwardsHaveNoOrder() {
        // The first read saw 1, then a later read saw 0 with no write of 0 between them.
        History<Op, Integer> history = new History<>(1, true, List.of(List.of(
            call(0, 0, Op.write(1), null, 0, 10),
            call(0, 1, Op.read(), 1, 1, 2),
            call(0, 2, Op.read(), 0, 3, 4))));
        assertFalse(Checker.check(REGISTER, history).passed());
    }

    @Test
    void stateCarriesFromOneWaveToTheNext() {
        // Wave 0 may end with 1 or 2; wave 1's read of 2 fits, its read of 3 does not.
        Event<Op, Integer> write1 = call(0, 0, Op.write(1), null, 0, 10);
        Event<Op, Integer> write2 = call(0, 1, Op.write(2), null, 0, 10);
        assertTrue(Checker.check(REGISTER, new History<>(1, true, List.of(
            List.of(write1, write2), List.of(call(1, 0, Op.read(), 2, 20, 21))))).passed());
        assertFalse(Checker.check(REGISTER, new History<>(1, true, List.of(
            List.of(write1, write2), List.of(call(1, 0, Op.read(), 3, 20, 21))))).passed());
    }

    @Test
    void parallelFailureIsAConcurrencyBug() {
        // A register that only goes wrong when the calls overlap: every read returns the wave's call count.
        AtomicInteger runs = new AtomicInteger();
        Driver driver = new Driver(7, 4, true, TestClock.start());
        AssertionError error = assertThrows(AssertionError.class, () -> Checker.assertOneAtATimeThenParallel(
            driver, runs::incrementAndGet,
            (d, run) -> Checker.check(REGISTER, d.run(1,
                (wave, calls, random) -> java.util.Collections.nCopies(calls, Op.read()),
                op -> d.parallel() ? 5 : 0,
                wave -> { }))));
        assertTrue(error.getMessage().startsWith("CONCURRENCY BUG"), error.getMessage());
        assertTrue(error.getMessage().contains("seed=7"), error.getMessage());
        // Every read fails, so shrinking keeps one read of the four.
        assertTrue(error.getMessage().contains("sends 1 of its 4 calls"), error.getMessage());
    }

    @Test
    void shrinkingKeepsTheSeedsCallsThatStillFail() {
        // Every read returns 3, and nothing writes 3 before wave 0's read, so that read alone still fails.
        Driver driver = new Driver(7, 3, false, TestClock.start());
        Checker.Run<Object> run = (d, target) -> Checker.check(REGISTER, d.run(2,
            (wave, calls, random) -> wave == 0
                ? List.of(Op.write(1), Op.write(2), Op.read())
                : List.of(Op.read(), Op.write(3), Op.read()),
            op -> op.value() != null ? null : 3,
            wave -> { }));
        Verdict failed = run.run(driver, null);
        assertFalse(failed.passed());
        Checker.Shrink shrink = Checker.shrink(driver, () -> null, run, failed, 10_000);
        assertTrue(shrink != null && shrink.keep().equals(java.util.Set.of("0.2")), String.valueOf(shrink));
        assertFalse(shrink.verdict().passed());
    }

    @Test
    void aPassingVerdictHoldsAnOrderOfEveryCall() {
        History<Op, Integer> history = new History<>(1, true, List.of(List.of(
            call(0, 0, Op.write(1), null, 0, 10),
            call(0, 1, Op.read(), 1, 1, 2))));
        Verdict verdict = Checker.check(REGISTER, history);
        assertTrue(verdict.passed());
        // The read saw 1, so the write goes first.
        assertTrue(verdict.run().order().size() == 2);
        assertTrue(verdict.run().order().get(0).event().index() == 0);
        assertTrue(verdict.run().order().get(1).after().equals(1));
    }

    @Test
    void oneAtATimeFailureIsAStateBug() {
        Driver driver = new Driver(7, 4, true, TestClock.start());
        AssertionError error = assertThrows(AssertionError.class, () -> Checker.assertOneAtATimeThenParallel(
            driver, () -> null,
            (d, target) -> Checker.check(REGISTER, d.run(1,
                (wave, calls, random) -> List.of(Op.read()),
                op -> 5,
                wave -> { }))));
        assertTrue(error.getMessage().startsWith("STATE BUG"), error.getMessage());
    }

    @Test
    void notConcurrentDriverRunsOnlyOneAtATime() {
        AtomicInteger runs = new AtomicInteger();
        Driver driver = new Driver(7, 4, false, TestClock.start());
        Checker.assertOneAtATimeThenParallel(driver, runs::incrementAndGet,
            (d, run) -> Verdict.pass());
        assertTrue(runs.get() == 1);
    }
}
