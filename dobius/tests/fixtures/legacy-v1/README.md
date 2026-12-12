# Legacy data compatibility fixtures

These two modules preserve the retired V1 writer's behavior for the V2
data-isolation regression. They are not an application: there is no desktop
entry point, UI, package, server or release configuration here.

Recovered from the root electron directory at commit 632ab2cd. The config
manager's sibling guard import uses .mjs after relocation. Keep them test-only;
the existing V2 packaging configuration ships compiled out/ and resources.
