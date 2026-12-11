package com.velo.app

import android.app.Application

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        U.init(this)
        S.init(this)
        Hist.init(this)
        Notif.init(this)
        DM.init(this)
        Engine.init(this)
    }
}
