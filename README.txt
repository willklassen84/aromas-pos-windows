RESTAURANTE AROMA'S - WINDOWS DESKTOP BUILD

This project wraps the tested local POS HTML app in Electron for Windows.
The original application files are preserved in Aromas_POS_Replacement/.

BUILD ON GITHUB:
1. Create a NEW GitHub repository (recommended: aromas-pos-windows).
2. Upload the contents of this ZIP to the repository root (not the ZIP itself).
3. Open the repository's Actions tab.
4. Select "Build Aroma's POS for Windows" and click "Run workflow".
5. When the run completes, open it and download the artifact named
   "Aromas-POS-Windows-EXE". It contains the installer and portable EXE.

The Windows build uses the same localStorage-based app data and opens the
existing print windows through the Windows print system. Printer selection
and paper settings remain managed by Windows.
