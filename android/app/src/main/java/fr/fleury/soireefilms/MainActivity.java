package fr.fleury.soireefilms;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/** Soirée films sur le projecteur : la page en ligne, en plein écran, pilotée à la télécommande. */
public class MainActivity extends Activity {
    private WebView web;
    private FrameLayout racine;
    private View pleinEcran;
    private WebChromeClient.CustomViewCallback finPleinEcran;

    @Override
    protected void onCreate(Bundle etat) {
        super.onCreate(etat);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        racine = new FrameLayout(this);
        racine.setBackgroundColor(Color.BLACK);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        racine.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(racine);
        cacherBarres();

        WebSettings r = web.getSettings();
        r.setJavaScriptEnabled(true);
        r.setDomStorageEnabled(true);
        r.setDatabaseEnabled(true);
        r.setMediaPlaybackRequiresUserGesture(false);
        r.setLoadWithOverviewMode(true);
        r.setUseWideViewPort(true);
        r.setUserAgentString(r.getUserAgentString() + " SoireeFilmsTV");

        web.addJavascriptInterface(new Pont(), "SoireeTV");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if ("dafleury.github.io".equals(u.getHost())) return false;
                // liens extérieurs (YouTube, plateformes) : on laisse l'appli du projecteur s'en charger
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { /* aucune appli */ }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View vue, CustomViewCallback fin) {
                if (pleinEcran != null) { fin.onCustomViewHidden(); return; }
                pleinEcran = vue; finPleinEcran = fin;
                racine.addView(vue, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                cacherBarres();
            }
            @Override
            public void onHideCustomView() { quitterPleinEcran(); }
        });
        if (etat != null) web.restoreState(etat); else web.loadUrl(BuildConfig.ADRESSE);
        web.requestFocus();
    }

    /** Pont avec la page : lancer l'appli d'une plateforme (Netflix, Prime Video, Canal+…) installée sur le projecteur.
     *  « paquets » = noms d'applis possibles séparés par des virgules ; « adresse » = lien vers le film ou sa recherche. */
    private class Pont {
        @JavascriptInterface
        public boolean lancer(String paquets, String adresse) {
            Uri u = adresse == null || adresse.isEmpty() ? null : Uri.parse(adresse);
            for (String p : (paquets == null ? "" : paquets).split(",")) {
                p = p.trim(); if (p.isEmpty()) continue;
                if (u != null) {
                    try { Intent i = new Intent(Intent.ACTION_VIEW, u); i.setPackage(p); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(i); return true; } catch (Exception e) { /* l'appli ne sait pas ouvrir ce lien */ }
                }
                Intent l = getPackageManager().getLeanbackLaunchIntentForPackage(p);
                if (l == null) l = getPackageManager().getLaunchIntentForPackage(p);
                if (l != null) { try { l.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(l); return true; } catch (Exception e) { /* suivante */ } }
            }
            if (u != null) { try { startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { /* rien */ } }
            return false;
        }
        @JavascriptInterface
        public boolean installee(String paquets) {
            for (String p : (paquets == null ? "" : paquets).split(",")) {
                p = p.trim(); if (p.isEmpty()) continue;
                if (getPackageManager().getLeanbackLaunchIntentForPackage(p) != null || getPackageManager().getLaunchIntentForPackage(p) != null) return true;
            }
            return false;
        }
    }

    private void quitterPleinEcran() {
        if (pleinEcran == null) return;
        racine.removeView(pleinEcran);
        pleinEcran = null;
        web.setVisibility(View.VISIBLE);
        if (finPleinEcran != null) finPleinEcran.onCustomViewHidden();
        finPleinEcran = null;
        web.requestFocus();
    }

    private void cacherBarres() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent ev) {
        if (code == KeyEvent.KEYCODE_BACK) { retour(); return true; }
        return super.onKeyDown(code, ev);
    }

    @Override
    public void onBackPressed() { retour(); }

    /** Retour : d'abord la page (bande-annonce, fenêtre ouverte…), sinon on quitte l'appli. */
    private void retour() {
        if (pleinEcran != null) { quitterPleinEcran(); return; }
        web.evaluateJavascript("(window.retourTV && window.retourTV()) ? 'oui' : 'non'", res -> {
            if (res == null || !res.contains("oui")) finish();
        });
    }

    @Override
    public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) cacherBarres(); }

    @Override
    protected void onSaveInstanceState(Bundle etat) { super.onSaveInstanceState(etat); web.saveState(etat); }

    @Override
    protected void onPause() { super.onPause(); web.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }
}
