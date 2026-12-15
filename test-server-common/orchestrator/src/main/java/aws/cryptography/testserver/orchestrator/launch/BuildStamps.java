package aws.cryptography.testserver.orchestrator.launch;

import java.nio.file.Path;

/**
 * The two build stamps of a server whose coverage build and plain build write the same binary.
 *
 * <p>A coverage build keeps {@code .<product>-build-stamp}, the stamp CI caches with its prebuilt
 * servers, since CI only makes coverage builds. A plain build has {@code .<product>-plain-build-stamp}.
 * Writing one stamp clears the other, because the binary is now the other kind. So a run never
 * reuses a binary built the other way: a plain binary records no coverage.
 */
final class BuildStamps {

    private final BuildStamp current;
    private final BuildStamp other;

    private BuildStamps(BuildStamp current, BuildStamp other) {
        this.current = current;
        this.other = other;
    }

    /** The stamps of a build in {@code serverDir}; {@code coverage} says which kind this run builds. */
    static BuildStamps of(Path serverDir, String product, boolean coverage) {
        BuildStamp coverageStamp = new BuildStamp(serverDir, product);
        BuildStamp plainStamp = new BuildStamp(serverDir, product + "-plain");
        return coverage ? new BuildStamps(coverageStamp, plainStamp) : new BuildStamps(plainStamp, coverageStamp);
    }

    /** The stamp of this run's kind of build. */
    BuildStamp current() {
        return current;
    }

    /** Records a build of this run's kind, and clears the other kind's stamp. */
    void write(String language, String commit, Boolean dirty) throws ServerLaunchException {
        // A null commit clears a stamp.
        other.write(language, null, dirty);
        current.write(language, commit, dirty);
    }
}
