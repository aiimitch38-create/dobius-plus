# Retire the legacy root application

Carson requested removal of the old 1.0.x application after confirming his
aiimitch38-create/dobius-plus fork is the product repository. The fork's old
main is 1.0.64; the installed V2 lineage also retains an older root V1 tree.

Remove the root desktop/PWA implementation and its packaging/configuration.
Keep the V2 application under dobius/, its lockfile, release scripts and data
migration protections. Make root package commands a private V2 launcher.

The retained-code dependency scan found one cross-tree dependency: the legacy
data-isolation regression imports the V1 writer guard and config manager.
Preserve those two modules as nonshipping compatibility test fixtures, update
the regression paths, and replace its obsolete V1-main startup assertion with
a check that the old launch/package entry points are absent.

Keep the old fork main recoverable through a local archive ref and Git history.
No history rewrite, GitHub default-branch change, remote push, app install,
restart or data-directory change is part of this local retirement commit.

Validation: launcher targets resolve in dobius/package.json; legacy entry paths
are absent; migration/isolation and documentation checks pass; V2 production
source and package dependencies remain unchanged. Full application build and
typecheck are outside this removal checkpoint; no new dependencies installed.

Executed: 23 tests passed across legacy data-isolation, legacy-config migration
and documentation-reference suites, using existing dependencies, Node24,
one worker and a 384MiB heap cap. The root launcher target/path checks and
git diff whitespace check also passed. Only the relocated isolation test
changed under V2 src/; V2 production source, package and lockfile are unchanged.
