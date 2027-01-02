package aws.cryptography.testserver.tests;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A breadth-first walk of any model's states, which finds each cell and the shortest way to reach it.
 *
 * <p>A cell is a state, in words, and one kind of call in it, like "fresh entry | get".
 * The walk starts at {@link Space#start}. From each node it reached, it tries every call of {@link Space#tries},
 * and keeps the first node it reached each cell from, with the nodes the call can lead to.
 * Those nodes give each cell's state after, so the dashboard can draw the state machine's arrows.
 * A call with one outcome leads to a node every server reaches, so the walk goes on from there;
 * a call with more than one outcome ends that path.
 * {@link Space#others} are calls the walk also makes but keeps no cell of, like a put of another key that can evict this one.
 *
 * @see Parts
 */
public final class Walk {

    private Walk() {
    }

    /**
     * What a model's walk needs.
     *
     * @param <N> a node: the model's state and whatever else the walk keeps, like the clock and the calls that reached it
     * @param <T> a call to try
     */
    public interface Space<N, T> {
        N start();

        /** What tells two nodes apart: the walk goes on from only the first node of each signature. */
        String signature(N node);

        /** How many calls reached {@code node}. */
        int depth(N node);

        /** What {@code node} says in words, like "fresh entry"; the first half of a cell. */
        String state(N node);

        /** The calls to try in {@code node}, each one a cell. */
        List<T> tries(N node);

        /** The kind of call, in words, like "get"; the second half of a cell. */
        String operation(T t);

        /** The node after each outcome of {@code t} in {@code node}; none when the model allows no outcome. */
        List<N> step(N node, T t);

        /** Calls that change the state without being a cell. */
        default List<T> others(N node) {
            return List.of();
        }

        /** The nodes the walk goes on from after one of {@link #others}; by default the outcomes of {@link #step}. */
        default List<N> stepOther(N node, T t) {
            return step(node, t);
        }
    }

    /**
     * One cell: the first node the walk tried its call in, the call, and the node after each outcome.
     *
     * @param after the states after, in words, in the order of {@code outcomes}, without repeats
     */
    public record Cell<N, T>(String state, String operation, N before, T call, List<N> outcomes, List<String> after) {
        public String id() {
            return state + " | " + operation;
        }
    }

    /** Every cell that the walk reaches within {@code maxDepth} calls, in the order it found them. */
    public static <N, T> List<Cell<N, T>> breadthFirst(Space<N, T> space, int maxDepth) {
        Map<String, Cell<N, T>> cells = new LinkedHashMap<>();
        Set<String> seen = new HashSet<>();
        Deque<N> queue = new ArrayDeque<>();
        queue.add(space.start());
        while (!queue.isEmpty()) {
            N node = queue.removeFirst();
            if (!seen.add(space.signature(node)) || space.depth(node) > maxDepth) {
                continue;
            }
            String state = space.state(node);
            for (T t : space.tries(node)) {
                List<N> outcomes = space.step(node, t);
                String id = state + " | " + space.operation(t);
                if (!cells.containsKey(id) && !outcomes.isEmpty()) {
                    List<String> after = outcomes.stream().map(space::state).distinct().toList();
                    cells.put(id, new Cell<>(state, space.operation(t), node, t, List.copyOf(outcomes), after));
                }
                if (outcomes.size() == 1) {
                    queue.add(outcomes.get(0));
                }
            }
            for (T t : space.others(node)) {
                List<N> outcomes = space.stepOther(node, t);
                if (outcomes.size() == 1) {
                    queue.add(outcomes.get(0));
                }
            }
        }
        return new ArrayList<>(cells.values());
    }
}
