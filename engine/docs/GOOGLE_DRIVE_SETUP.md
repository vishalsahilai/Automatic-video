# Google Drive OAuth setup

1. Create a Google Cloud project.
2. Enable **Google Drive API** in APIs & Services → Library.
3. Configure OAuth consent. For a private/testing app, add the account that owns the MoneyAtlas folder as a test user.
4. Create Credentials → OAuth client ID → **Desktop app**.
5. Download JSON and save it as `credentials.json` in the Money Atlas project root.
6. Set this structure in Drive:

```text
MoneyAtlas/Projects/MA_2026_001/input/images
MoneyAtlas/Projects/MA_2026_001/output
```

7. Open the `MoneyAtlas` folder and copy the ID after `/folders/` from the browser URL into `.env`:

```text
DRIVE_ROOT_FOLDER_ID=your_folder_id_here
```

8. Run `money-atlas auth`. Approve the Drive scope in the browser. `token.json` is created locally and refreshed automatically.

Never commit or share `.env`, `credentials.json`, or `token.json`. The ZIP allowlist rules exclude them. A 403 normally means the API is disabled, the OAuth test user is missing, or the signed-in account cannot access the configured root. A 404 normally means the folder ID or project structure is wrong.

