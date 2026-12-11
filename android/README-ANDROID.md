# VELO for Android - in the same repository as the desktop app

Folder layout after you extract the zip INTO your VELO project folder (the one with package.json):

    VELO_Downloader/
      .github/workflows/android.yml   (the APK builder)
      android/                        (the whole Android app)
      src/ ... package.json ...       (your desktop app, untouched)

Steps
1. Extract the zip into your VELO project folder. Nothing of the desktop app is changed.
2. Upload to GitHub: on the repository page press "Add file" > "Upload files" and drag in the  android  folder and the  .github  folder, then "Commit changes".
   (If you use git: git add android .github  then commit and push.)
   If the .github folder does not upload: "Add file" > "Create new file", name it  .github/workflows/android.yml,  paste the file text, commit.
3. Open the "Actions" tab. "Build VELO Android APK" starts by itself (about 10 minutes).
4. Create the Android release: Releases > "Draft a new release" > tag  android-v0.1.0  (type it, choose "Create new tag") > title "VELO for Android 0.1.0" > Publish.
   GitHub builds again and attaches  VELO-Android.apk  to that release by itself. People download the APK from that release.
5. Install: copy VELO-Android.apk to the phone, open it, allow "install unknown apps".

Your desktop release v0.1.0 is not affected. Desktop and Android each keep their own release.
If the build shows a red cross, open the run, copy the red error lines and send them to me.
