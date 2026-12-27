/**
 * A customer's first message from a Meta ad reaches linked devices without its content: the content has to be asked from the
 * phone. The Baileys inside Evolution 2.3.x (7.0.0-rc.9) confirms such a message and drops it. This teaches it to ask, the way
 * Baileys 7.2 does. It runs while the image is built, and stops the build if the code is not exactly the code it knows.
 */
const fs = require("node:fs");
const path = require("node:path");

const root = process.argv[2] || "/evolution/node_modules/baileys";
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
if (version !== "7.0.0-rc.9") {
  console.error(`Unknown Baileys version ${version}: nothing was changed.`);
  process.exit(1);
}

const EDITS = {
  "lib/Socket/messages-recv.js": [
    [
      `    const requestPlaceholderResend = async (messageKey) => {`,
      `    const requestPlaceholderResend = async (messageKey, original) => {`,
    ],
    // What arrived with the empty message (the hidden id next to the number, the name) is kept for when the phone answers.
    [
      `            await placeholderResendCache.set(messageKey?.id, true);`,
      `            await placeholderResendCache.set(messageKey?.id, original || true);`,
    ],
    // A sleeping phone may answer late; until then the cache keeps those details (and nothing is asked twice).
    [
      `        }, 15000);
        return sendPeerDataOperationMessage(pdoMessage);`,
      `        }, 30 * 60 * 1000).unref?.();
        return sendPeerDataOperationMessage(pdoMessage);`,
    ],
    [
      `                    if (msg?.messageStubParameters?.[0] === MISSING_KEYS_ERROR_TEXT ||
                        msg.messageStubParameters?.[0] === NO_MESSAGE_FOUND_ERROR_TEXT) {`,
      `                    if (msg.messageStubParameters?.[0] === NO_MESSAGE_FOUND_ERROR_TEXT) {
                        const kind = getBinaryNodeChild(node, 'unavailable')?.attrs?.type || '';
                        const chat = msg.key.remoteJid || '';
                        const fresh = unixTimestampSeconds() - Number(msg.messageTimestamp || 0) < 14 * 24 * 60 * 60;
                        if (fresh && (isPnUser(chat) || isLidUser(chat)) && !/^(bot|hosted|view_once)_unavailable/.test(kind)) {
                            const asked = { remoteJid: msg.key.remoteJid, fromMe: msg.key.fromMe, id: msg.key.id, participant: msg.key.participant };
                            const original = { key: { ...msg.key }, messageTimestamp: msg.messageTimestamp, pushName: msg.pushName, verifiedBizName: msg.verifiedBizName };
                            cleanMessage(original, authState.creds.me.id, authState.creds.me.lid);
                            console.log('[nova-ads] empty message, asking the phone', msg.key.id);
                            requestPlaceholderResend(asked, original).catch(err => console.warn('[nova-ads] asking the phone failed', msg.key.id, err?.message));
                        }
                    }
                    if (msg?.messageStubParameters?.[0] === MISSING_KEYS_ERROR_TEXT ||
                        msg.messageStubParameters?.[0] === NO_MESSAGE_FOUND_ERROR_TEXT) {`,
    ],
  ],
  "lib/Utils/process-message.js": [
    [
      `                        if (retryResponse) {
                            const webMessageInfo = proto.WebMessageInfo.decode(retryResponse.webMessageInfoBytes);`,
      `                        if (retryResponse?.webMessageInfoBytes) {
                            let webMessageInfo = proto.WebMessageInfo.decode(retryResponse.webMessageInfoBytes);
                            const answered = webMessageInfo.key?.id;
                            const original = answered ? await placeholderResendCache?.get(answered) : undefined;
                            if (answered) {
                                await placeholderResendCache?.del(answered);
                            }
                            if (original && typeof original === 'object') {
                                webMessageInfo = { ...original, message: webMessageInfo.message, messageTimestamp: webMessageInfo.messageTimestamp || original.messageTimestamp };
                            }
                            console.log('[nova-ads] the phone sent the message', answered);`,
    ],
  ],
};

/**
 * Evolution handles the messages of a number one after the other, and after each one asks WhatsApp for the customer's picture. When
 * WhatsApp does not answer, everything behind it (new messages, «delivered» marks) waits a full minute per message. Wait 3 seconds,
 * then stop asking for pictures for 5 minutes; messages keep flowing and the picture comes another time.
 */
EDITS["lib/Socket/chats.js"] = [
  [
    `    const profilePictureUrl = async (jid, type = 'preview', timeoutMs) => {`,
    `    let picturesQuietUntil = 0;
    const profilePictureUrl = async (jid, type = 'preview', timeoutMs) => {
        if (Date.now() < picturesQuietUntil) {
            return undefined;
        }`,
  ],
  [
    `            content: [{ tag: 'picture', attrs: { type, query: 'url' } }]
        }, timeoutMs);`,
    `            content: [{ tag: 'picture', attrs: { type, query: 'url' } }]
        }, timeoutMs || 3000).catch(error => {
            if (error?.output?.statusCode === 408) {
                picturesQuietUntil = Date.now() + 5 * 60 * 1000;
                console.log('[nova-pictures] WhatsApp does not answer about pictures, not asking for 5 minutes');
                return undefined;
            }
            throw error;
        });
        if (!result) {
            return undefined;
        }`,
  ],
];

/**
 * WhatsApp delivers contacts' statuses in a form this Baileys does not know and never confirms, so WhatsApp closes the connection
 * every 50 minutes. After a reconnect it hands over what was missed 100 at a time and keeps the rest, new messages included, until
 * asked again; this Baileys asks once. So messages came late in batches, by hours on a busy number. Confirm statuses, keep asking
 * until WhatsApp says that was all, and let one bad item not stop the ones after it: the way Baileys 7.2 and 7.3 do.
 */
EDITS["lib/Socket/messages-recv.js"].push(
  [
    `    const makeOfflineNodeProcessor = () => {`,
    `    const handleStatus = async (node) => {
        await sendMessageAck(node);
    };
    const makeOfflineNodeProcessor = () => {`,
  ],
  [
    `            ['notification', handleNotification]
        ]);`,
    `            ['notification', handleNotification],
            ['status', handleStatus]
        ]);`,
  ],
  [
    `                    await nodeProcessor(node);
                }`,
    `                    try {
                        await nodeProcessor(node);
                    }
                    catch (error) {
                        onUnexpectedError(error, `+"`processing offline ${type}`"+`);
                    }
                }`,
  ],
  [
    `    ws.on('CB:ack,class:message', (node) => {`,
    `    ws.on('CB:status', async (node) => {
        await processNode('status', node, 'handling status', handleStatus);
    });
    ws.on('CB:ack,class:message', (node) => {`,
  ],
);
EDITS["lib/Socket/socket.js"] = [
  [
    `    const onMessageReceived = async (data) => {`,
    `    let catchingUp = false;
    let heldSinceAsked = 0;
    let heldTotal = 0;
    let askAgainTimer;
    const askForHeld = async () => {
        heldSinceAsked = 0;
        try {
            await sendNode({ tag: 'ib', attrs: {}, content: [{ tag: 'offline_batch', attrs: { count: '100' } }] });
        }
        catch (error) {
            logger.warn({ error }, 'failed to request offline batch');
            if (catchingUp && !closed && ws.isOpen) {
                clearTimeout(askAgainTimer);
                askAgainTimer = setTimeout(() => void (catchingUp && !closed && askForHeld()), 1000);
            }
        }
    };
    const stopCatchingUp = () => {
        catchingUp = false;
        clearTimeout(askAgainTimer);
    };
    // Asks for the next 100 once the current ones stop arriving.
    const noteHeld = (frame) => {
        if (!catchingUp || frame.attrs?.offline === undefined) {
            return;
        }
        heldSinceAsked += 1;
        heldTotal += 1;
        clearTimeout(askAgainTimer);
        askAgainTimer = setTimeout(() => void (catchingUp && !closed && heldSinceAsked && askForHeld()), 100);
    };
    const onMessageReceived = async (data) => {`,
  ],
  [
    `                const msgId = frame.attrs.id;`,
    `                noteHeld(frame);
                const msgId = frame.attrs.id;`,
  ],
  [
    `        await sendNode({
            tag: 'ib',
            attrs: {},
            content: [{ tag: 'offline_batch', attrs: { count: '100' } }]
        });`,
    `        stopCatchingUp();
        catchingUp = true;
        heldTotal = 0;
        await askForHeld();`,
  ],
  [
    `    ws.on('CB:ib,,offline', (node) => {`,
    `    ws.on('CB:ib,,offline', (node) => {
        stopCatchingUp();
        console.log('[nova-offline] WhatsApp handed over everything it was holding:', heldTotal);`,
  ],
];

const ready = [];
for (const [file, edits] of Object.entries(EDITS)) {
  const full = path.join(root, file);
  let text = fs.readFileSync(full, "utf8");
  for (const [from, to] of edits) {
    if (text.split(from).length !== 2) {
      console.error(`${file}: the expected code was not found once: nothing was changed.`);
      process.exit(1);
    }
    text = text.replace(from, () => to);
  }
  ready.push([full, text]);
}
for (const [full, text] of ready) fs.writeFileSync(full, text);
console.log("Done: ad messages are asked from the phone, and pictures and contacts' statuses no longer hold messages back.");
