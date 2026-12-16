import { getPushStatus, registerPushSubscription, unregisterPushSubscription } from "@/modules/notifications/notifications.functions";
import { currentSubscription, deviceLabel, pushSupport, permissionState, subscribeThisDevice, subscriptionKeys, unsubscribeThisDevice } from "./push-client";

/** After sign-in: a device that already allowed notifications follows the account that is signed in now. */
export async function syncPushSubscription(): Promise<void> {
  if (!pushSupport().ok || permissionState() !== "granted") return;
  let subscription = await currentSubscription();
  if (!subscription) {
    // The person already allowed notifications on this browser (sign-out removed the subscription): turn them back on silently.
    const status = await getPushStatus();
    if (!status.publicKey) return;
    const fresh = await subscribeThisDevice(status.publicKey);
    await registerPushSubscription({ data: { ...fresh, userAgent: navigator.userAgent.slice(0, 300), deviceLabel: deviceLabel() } });
    return;
  }
  const keys = subscriptionKeys(subscription);
  if (!keys.p256dh || !keys.auth) return;
  await registerPushSubscription({ data: { ...keys, userAgent: navigator.userAgent.slice(0, 300), deviceLabel: deviceLabel() } });
}

/**
 * Before sign-out: this device stops receiving this account's notifications, so the next person
 * on a shared device does not see them. It never blocks signing out for more than a few seconds.
 */
export async function forgetThisDevice(): Promise<void> {
  try {
    await Promise.race([
      (async () => {
        const endpoint = await unsubscribeThisDevice();
        if (endpoint) await unregisterPushSubscription({ data: { endpoint } });
      })(),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch {
    /* signing out matters more than cleaning up */
  }
}
