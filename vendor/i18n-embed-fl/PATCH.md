# i18n-embed-fl 0.9.4

Source from the Cargo registry package i18n-embed-fl 0.9.4, distributed under the included MIT license. The workspace patch sorts named argument literals by their string value before emitting insertions. The upstream HashMap iteration could change generated tokens between compiler processes. This application uses the macro through age. Keep this patch scoped to the locked version and recheck it before updating.

The workspace uses the library and translation assets only. Upstream development tests, doctests and dev dependencies are omitted. Rustfmt and Clippy edits use equivalent borrowed values, Option handling and constructors. No changes were made to the age algorithms or file format.
