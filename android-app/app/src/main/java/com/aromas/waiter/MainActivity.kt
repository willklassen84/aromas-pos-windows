package com.aromas.waiter

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var web: WebView

    companion object {
        private const val CAMERA_PERMISSION_REQUEST = 4101
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.webViewClient = WebViewClient()
        web.webChromeClient = WebChromeClient()
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.allowFileAccess = true
        web.settings.allowUniversalAccessFromFileURLs = true
        web.addJavascriptInterface(AromasBridge(), "AromasAndroid")
        web.loadUrl("file:///android_asset/index.html")
        setContentView(web)
    }

    private fun startQrScanner() {
        try {
            IntentIntegrator(this)
                .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setPrompt("Escanee el código QR de Dispositivos en la PC")
                .setBeepEnabled(false)
                .setOrientationLocked(false)
                .initiateScan()
        } catch (e: Exception) {
            showScannerError("No se pudo abrir el escáner QR: ${e.message ?: "error desconocido"}")
        }
    }

    private fun showScannerError(message: String) {
        if (::web.isInitialized) {
            web.post {
                web.evaluateJavascript(
                    "document.getElementById('status').textContent=" + JSONObject.quote(message),
                    null
                )
            }
        }
    }

    inner class AromasBridge {
        @JavascriptInterface
        fun scanQr() {
            runOnUiThread {
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    startQrScanner()
                } else {
                    requestPermissions(
                        arrayOf(Manifest.permission.CAMERA),
                        CAMERA_PERMISSION_REQUEST
                    )
                }
            }
        }

        @JavascriptInterface
        fun getVersionName(): String {
            return packageManager.getPackageInfo(packageName, 0).versionName ?: "1.1.0"
        }

        @JavascriptInterface
        fun openUpdateUrl(url: String) {
            val uri = Uri.parse(url)
            val host = uri.host ?: return
            if (uri.scheme != "https" || (host != "github.com" && !host.endsWith(".githubusercontent.com"))) return
            runOnUiThread {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == CAMERA_PERMISSION_REQUEST) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startQrScanner()
            } else {
                showScannerError("Permiso de cámara denegado. Autorice la cámara para escanear el QR.")
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data)
        if (result != null) {
            val contents = result.contents
            if (!contents.isNullOrBlank()) {
                web.post {
                    web.evaluateJavascript("window.onAromasQrScanned(" + JSONObject.quote(contents) + ")", null)
                }
            } else {
                showScannerError("Escaneo cancelado. Puede intentar nuevamente.")
            }
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }
}
