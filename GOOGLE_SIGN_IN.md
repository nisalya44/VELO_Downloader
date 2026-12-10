# Google sign-in in VELO

Google sign-in is in the account button at the top right of the window, and in Settings > Account.

## Sign in to VELO with Google (your VELO account)

You sign in on Google's own page in your **default browser** (Google does not allow this inside
embedded browsers). When you return to VELO, your name, email and picture appear in the account
button. VELO keeps only those three things. It does not store any Google token or password.

This needs a Google OAuth client ID. It takes about five minutes, once:

1. Open https://console.cloud.google.com/ and create (or choose) a project.
2. **APIs & Services > OAuth consent screen**: pick *External*, fill in the app name (VELO) and your
   email. Under *Scopes* add `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`.
   While the app is in *Testing*, add every Google account that should be able to sign in under
   *Test users*. Click *Publish app* when you want anyone to be able to sign in.
3. **APIs & Services > Credentials > Create credentials > OAuth client ID**, application type
   **Desktop app**. Copy the client ID and client secret (for a desktop app the secret is not
   confidential; Google requires it for the code exchange).
4. Give VELO the two values, either way:
   - copy `google-oauth.example.json` to `google-oauth.json` in the VELO project folder and fill it in
     (you can also drop in the JSON file Google lets you download), or
   - set the environment variables `VELO_GOOGLE_CLIENT_ID` and `VELO_GOOGLE_CLIENT_SECRET`.
5. Restart VELO. `google-oauth.json` is in `.gitignore`; do not commit it.

VELO also looks for `google-oauth.json` in its user-data folder, which is handy for an installed build.

## Google sign-in inside VELO's tabs

This does not work, and VELO does not try. Google rejects sign-in from embedded browsers ("This
browser or app may not be secure"), and VELO does not disguise itself to get around that. If a page
or tab tries to open Google sign-in, VELO shows a notice pointing to the account button instead.
Use "Sign in to VELO with Google" above, which Google supports.
