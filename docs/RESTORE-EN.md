# Restore package states and undo batches

These instructions describe the development branch. Check `tools/list` for your build and access level. Version 1.6.1 predates the new `expectedDigest` fields on `snapshot` and `rollback`.

## Restore a snapshot

Save a snapshot in the Snapshots tab or call `snapshot` with `action=save` and the device serial. A snapshot records system package states across profiles. Back up app data separately. Review every proposed removal because it can delete data.

In the desktop app, choose **Compare and restore** and select a JSON file. The app reads the selected file once. Review the proposed commands and warnings before approving. Escape cancels the dialog.

Through MCP, use `snapshot` with `action=list` and the device serial to obtain a saved ID. Pass that ID to `action=compare`. Omitting the ID opens the desktop picker. Paths supplied by the client are not supported. The same operations work with the CLI.

```powershell
$app = '.\CheKakDroidTrim.exe'
$device = 'emulator-5584'
& $app --call snapshot (@{serial=$device; action='list'} | ConvertTo-Json -Compress)
$request = @{serial=$device; action='compare'; id='replace-with-an-id-from-list.json'}
$plan = & $app --call snapshot ($request | ConvertTo-Json -Compress) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$plan.digest) { throw 'Comparison failed' }
$plan | ConvertTo-Json -Depth 10
```

Check `notes` for missing profiles, missing packages and firmware changes. Check `summary` for each change. In `profileIdentities`, `matched` means the saved and current Android profile serial numbers agree. A numeric profile ID can be reused. A changed serial gives `replaced`, and missing or ambiguous evidence gives `unknown`. A legacy snapshot without the generation map can identify only system user 0. An explicit null map provides no identity.

If a target is blocked or its profile identity is unverified, the whole set of changes is blocked. To restore a smaller set, use `restore_selected` with a profile, package names and either a snapshot or a verified batch. Always review the new preview.

For a full restore, keep the same device and ID, change the action to `restore` and supply the comparison's `digest` as `expectedDigest`. To recheck without writing, keep `action=compare`. Saved snapshots are read again before applying changes. A file chosen through the picker is checked against the copy read at selection. A stale digest requires a new comparison. If a command fails after changes have started, sync again and check the actual states before retrying.

## Undo a batch

In the **Center** tab, select a batch and choose whether to include all profiles. The default is the current profile. Preview first. Changing the scope requires a new preview even if the package list happens to stay the same.

In MCP and CLI, omitting `user` includes **all profiles in the batch**. Select the active profile and pass its number explicitly to restrict the operation. Use `rollback` with `action=list`, then `action=preview` and a batch ID. Review `profiles`, `allProfiles`, `notes`, `applicable` and `summary`. Packages whose state no longer matches the recorded result are skipped. To apply, retain the batch ID and scope, set `action=apply` and pass the preview digest as `expectedDigest`.

Both tools accept clients that omit the optional digest. In that case the desktop confirmation covers the freshly computed plan. A digest never grants permission. Only the local user can approve changes.
