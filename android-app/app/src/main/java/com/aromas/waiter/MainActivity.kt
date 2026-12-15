package com.aromas.waiter

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val web = WebView(this)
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

    inner class AromasBridge {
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
}
