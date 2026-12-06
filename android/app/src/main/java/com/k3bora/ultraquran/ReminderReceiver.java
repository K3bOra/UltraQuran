package com.k3bora.ultraquran;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        ReminderScheduler.onAlarm(ctx, intent.getAction(), intent.getLongExtra(ReminderScheduler.WHEN, 0));
    }
}
