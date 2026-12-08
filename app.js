const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let availableVoices = [];
let mediaRecorder = null;
let recordingStream = null;
let recordingChunks = [];
let recordingTimer = null;
let recordingStartedAt = 0;
let voiceSample = null;
let voiceSampleUrl = null;
let clonedVoiceId = null;
let currentCloneAudio = null;
let currentCloneAudioUrl = null;
let speechRequestId = 0;

// ब्राउझरमधील सर्व नैसर्गिक (Natural Neural) आवाज लोड करणे
function loadVoices() {
    availableVoices = window.speechSynthesis.getVoices();
}
window.speechSynthesis.onvoiceschanged = loadVoices;
loadVoices();

function setAudioOutputStatus(message) {
    document.getElementById('audioOutputStatus').textContent = message;
}

function supportsAudioOutputSelection() {
    return typeof HTMLAudioElement !== 'undefined'
        && typeof HTMLAudioElement.prototype.setSinkId === 'function';
}

async function routeAudioElementToSelectedOutput(audioElement) {
    const outputSelect = document.getElementById('audioOutputDevice');
    const deviceId = outputSelect.value;

    if (typeof audioElement.setSinkId !== 'function') {
        if (!deviceId) return true;
        setAudioOutputStatus('Per-device routing is not supported here. Audio will use your system default output.');
        return false;
    }

    try {
        await audioElement.setSinkId(deviceId);
        if (!deviceId) {
            setAudioOutputStatus('Using the system default output. Native browser speech also uses the system default.');
            return true;
        }
        const deviceName = outputSelect.options[outputSelect.selectedIndex].textContent;
        setAudioOutputStatus(`HTML audio routed to ${deviceName}. Native browser speech still uses the system default output.`);
        return true;
    } catch (error) {
        console.error('Could not select audio output device:', error);
        if (deviceId) {
            let defaultRestored = false;
            try {
                await audioElement.setSinkId('');
                defaultRestored = true;
            } catch (fallbackError) {
                console.error('Could not restore the default audio output:', fallbackError);
            }
            outputSelect.value = '';
            setAudioOutputStatus(defaultRestored
                ? `Could not use that output device. Audio is falling back to the system default. ${error.message}`
                : `Could not use that output device or restore the default; audio may remain on its previous output. ${error.message}`);
        } else {
            setAudioOutputStatus(`Could not switch audio to the system default output: ${error.message}`);
        }
        return false;
    }
}

async function applySelectedAudioOutput() {
    const outputSelect = document.getElementById('audioOutputDevice');
    const deviceId = outputSelect.value;
    const audioElement = currentCloneAudio || document.getElementById('voiceSamplePreview');

    if (!deviceId) {
        if (audioElement && audioElement.src && typeof audioElement.setSinkId === 'function') {
            await routeAudioElementToSelectedOutput(audioElement);
        } else {
            setAudioOutputStatus('Using the system default output. Native browser speech also uses the system default.');
        }
        return;
    }

    if (!supportsAudioOutputSelection()) {
        setAudioOutputStatus('This browser does not support per-device audio routing. Audio will use your system default output.');
        return;
    }

    const deviceName = outputSelect.options[outputSelect.selectedIndex].textContent;
    if (!audioElement || !audioElement.src) {
        setAudioOutputStatus(`Selected ${deviceName} for HTML audio. Native browser speech still uses the system default output.`);
        return;
    }

    await routeAudioElementToSelectedOutput(audioElement);
}

async function refreshAudioOutputDevices() {
    const outputSelect = document.getElementById('audioOutputDevice');
    const refreshButton = document.getElementById('refreshAudioDevices');

    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        outputSelect.disabled = true;
        refreshButton.disabled = true;
        setAudioOutputStatus('Audio output device discovery is not supported in this browser.');
        return;
    }

    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const selectedDeviceId = outputSelect.value;
        const outputs = devices.filter(device => (
            device.kind === 'audiooutput' && device.deviceId && device.deviceId !== 'default'
        ));
        outputSelect.replaceChildren(new Option('System default (speakers)', ''));
        outputs.forEach((device, index) => {
            const label = device.label || `Audio output ${index + 1}`;
            outputSelect.add(new Option(label, device.deviceId));
        });

        const selectionIsAvailable = outputs.some(device => device.deviceId === selectedDeviceId);
        if (selectionIsAvailable) {
            outputSelect.value = selectedDeviceId;
        }

        await applySelectedAudioOutput();
        if (selectedDeviceId && !selectionIsAvailable) {
            setAudioOutputStatus('The selected device is no longer available. Using the system default output.');
        } else if (outputs.length === 0 && supportsAudioOutputSelection()) {
            setAudioOutputStatus('No additional output devices found. Using the system default output.');
        }
    } catch (error) {
        console.error('Could not enumerate audio output devices:', error);
        setAudioOutputStatus(`Could not refresh audio devices: ${error.message}`);
    }
}

// निवडलेल्या भाषेनुसार आणि जेंडरनुसार (Male/Female) सर्वोत्तम नैसर्गिक आवाज निवडणे
function getBestNaturalVoice(langCode, gender) {
    if (availableVoices.length === 0) loadVoices();

    const langPrefix = langCode.split('-')[0].toLowerCase();
    const matchingVoices = availableVoices.filter(v => v.lang.toLowerCase().startsWith(langPrefix));

    if (matchingVoices.length === 0) return null;

    const edgeNaturalVoices = matchingVoices.filter(v => /online\s*\(natural\)/i.test(v.name));
    const microsoftEdgeNaturalVoices = edgeNaturalVoices.filter(v => /microsoft/i.test(v.name));

    const femaleKeywords = ['female', 'woman', 'aarohi', 'swara', 'dhwani', 'tanishaa', 'pallavi', 'shruti', 'sapna', 'sobhana', 'vaani', 'subhasini', 'aria', 'jenny', 'zira', 'nanami', 'denise', 'katja', 'neerja', 'sara', 'sonia', 'heera', 'maria', 'eva', 'natasha'];
    const maleKeywords = ['male', 'manohar', 'madhur', 'niranjan', 'bashkar', 'valluvar', 'mohan', 'gagan', 'midhun', 'ojas', 'sukant', 'salman', 'andrew', 'guy', 'david', 'keita', 'henri', 'conrad', 'prabhat', 'ravi', 'arjun', 'ryan', 'thomas', 'mark', 'james'];

    const keywords = gender === 'female' ? femaleKeywords : maleKeywords;
    const matchesGender = voice => keywords.some(keyword => {
        const name = voice.name.toLowerCase();
        return keyword === 'male' || keyword === 'female'
            ? new RegExp(`\\b${keyword}\\b`).test(name)
            : name.includes(keyword);
    });
    const naturalGenderMatch = [
        ...microsoftEdgeNaturalVoices,
        ...edgeNaturalVoices
    ].find(matchesGender);

    if (naturalGenderMatch) return naturalGenderMatch;
    return matchingVoices.find(voice => matchesGender(voice)) || null;
}

function setCloneStatus(message) {
    document.getElementById('cloningStatus').textContent = message;
}

function updateCloneButtonState() {
    const apiKey = document.getElementById('elevenLabsApiKey').value.trim();
    const isRecording = mediaRecorder && mediaRecorder.state === 'recording';
    document.getElementById('createVoiceClone').disabled = !voiceSample || !apiKey || isRecording;
}

function stopClonePlayback() {
    if (currentCloneAudio) {
        currentCloneAudio.pause();
        currentCloneAudio.src = '';
        currentCloneAudio = null;
    }
    if (currentCloneAudioUrl) {
        URL.revokeObjectURL(currentCloneAudioUrl);
        currentCloneAudioUrl = null;
    }
}

function speakWithBrowserVoice(text, langCode) {
    if (document.getElementById('audioOutputDevice').value) {
        setAudioOutputStatus('Native browser speech uses the system default output. Set your virtual cable as the system default to route it into a call.');
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const selectedGender = document.getElementById('voiceGender').value;

    const bestVoice = getBestNaturalVoice(langCode, selectedGender);
    if (bestVoice) {
        utterance.voice = bestVoice;
    }
    utterance.lang = langCode;
    utterance.rate = 0.92;
    utterance.pitch = 1.0;

    // Keep punctuation intact so the speech engine can add its natural pauses.
    window.speechSynthesis.speak(utterance);
}

function getElevenLabsPresetVoiceId(gender) {
    return gender === 'female' ? '21m00Tcm4TlvDq8ikWAM' : 'pNInz6obpgDQGcFmaJgB';
}

// Use an ElevenLabs preset in Pro mode when a custom clone is unavailable.
async function speakNaturalVoice(text, langCode) {
    const requestId = ++speechRequestId;
    window.speechSynthesis.cancel();
    stopClonePlayback();

    const proMode = document.querySelector('input[name="speechMode"]:checked').value === 'pro';
    const apiKey = document.getElementById('elevenLabsApiKey').value.trim();

    if (!proMode || !apiKey) {
        speakWithBrowserVoice(text, langCode);
        return;
    }

    const selectedGender = document.getElementById('voiceGender').value;
    const voiceId = clonedVoiceId || getElevenLabsPresetVoiceId(selectedGender);
    if (!clonedVoiceId) {
        const voiceLabel = selectedGender === 'female' ? 'Female' : 'Male';
        setCloneStatus(`No custom clone is available. Using the ElevenLabs ${voiceLabel} preset voice.`);
    }

    try {
        const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
            method: 'POST',
            headers: {
                'xi-api-key': apiKey,
                'Content-Type': 'application/json',
                'Accept': 'audio/mpeg'
            },
            body: JSON.stringify({
                text,
                model_id: 'eleven_multilingual_v2'
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`ElevenLabs TTS request failed (${response.status}): ${errorText.slice(0, 250)}`);
        }

        const audioBlob = await response.blob();
        if (!audioBlob.size) throw new Error('ElevenLabs returned an empty audio response.');
        if (requestId !== speechRequestId) return;

        currentCloneAudioUrl = URL.createObjectURL(audioBlob);
        currentCloneAudio = new Audio(currentCloneAudioUrl);
        currentCloneAudio.onended = () => {
            if (requestId === speechRequestId) stopClonePlayback();
        };
        await routeAudioElementToSelectedOutput(currentCloneAudio);
        await currentCloneAudio.play();
    } catch (error) {
        if (requestId !== speechRequestId) return;
        console.error('ElevenLabs speech error:', error);
        stopClonePlayback();
        setCloneStatus(`${error.message} Using the standard neural voice instead.`);
        speakWithBrowserVoice(text, langCode);
    }
}

function stopVoiceSampleRecording() {
    if (recordingTimer) {
        clearInterval(recordingTimer);
        recordingTimer = null;
    }
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
}

async function recordVoiceSample() {
    const recordButton = document.getElementById('recordVoiceSample');
    const preview = document.getElementById('voiceSamplePreview');
    const countdown = document.getElementById('recordingCountdown');
    const createButton = document.getElementById('createVoiceClone');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        countdown.textContent = 'Voice recording is not supported in this browser. Use a current browser over HTTPS or localhost.';
        return;
    }

    recordButton.disabled = true;
    createButton.disabled = true;
    countdown.textContent = 'Requesting microphone permission...';

    try {
        recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const supportedMimeType = typeof MediaRecorder.isTypeSupported === 'function'
            ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
                .find(type => MediaRecorder.isTypeSupported(type))
            : '';
        const mimeType = supportedMimeType || '';
        mediaRecorder = mimeType
            ? new MediaRecorder(recordingStream, { mimeType })
            : new MediaRecorder(recordingStream);
        recordingChunks = [];

        mediaRecorder.ondataavailable = event => {
            if (event.data.size > 0) recordingChunks.push(event.data);
        };
        mediaRecorder.onerror = event => {
            countdown.textContent = `Recording failed: ${event.error ? event.error.message : 'unknown recorder error'}`;
        };
        mediaRecorder.onstop = () => {
            if (recordingTimer) {
                clearInterval(recordingTimer);
                recordingTimer = null;
            }
            recordingStream.getTracks().forEach(track => track.stop());
            recordingStream = null;

            const type = mediaRecorder.mimeType || 'audio/webm';
            voiceSample = new Blob(recordingChunks, { type });
            recordButton.disabled = false;
            if (!voiceSample.size) {
                countdown.textContent = 'No audio was captured. Please try recording again.';
                updateCloneButtonState();
                return;
            }

            if (voiceSampleUrl) URL.revokeObjectURL(voiceSampleUrl);
            voiceSampleUrl = URL.createObjectURL(voiceSample);
            preview.src = voiceSampleUrl;
            preview.hidden = false;
            routeAudioElementToSelectedOutput(preview);
            clonedVoiceId = null;
            countdown.textContent = '10-second sample ready. Play it back to review before creating your clone.';
            setCloneStatus('New sample ready. Create a new clone to use this recording.');
            updateCloneButtonState();
        };

        mediaRecorder.start();
        recordingStartedAt = Date.now();
        countdown.textContent = 'Recording: 10 seconds remaining';
        recordingTimer = setInterval(() => {
            const secondsRemaining = Math.max(0, Math.ceil((10000 - (Date.now() - recordingStartedAt)) / 1000));
            countdown.textContent = secondsRemaining > 0
                ? `Recording: ${secondsRemaining} second${secondsRemaining === 1 ? '' : 's'} remaining`
                : 'Finishing recording...';
            if (secondsRemaining === 0) stopVoiceSampleRecording();
        }, 250);
    } catch (error) {
        if (recordingStream) {
            recordingStream.getTracks().forEach(track => track.stop());
            recordingStream = null;
        }
        recordButton.disabled = false;
        countdown.textContent = `Could not record voice sample: ${error.message}`;
        updateCloneButtonState();
    }
}

function getRecordingFileName() {
    const mimeType = voiceSample.type.toLowerCase();
    const extension = mimeType.includes('mp4') ? 'm4a'
        : mimeType.includes('ogg') ? 'ogg'
            : mimeType.includes('wav') ? 'wav'
                : mimeType.includes('mpeg') ? 'mp3'
                    : 'webm';
    return `voice-sample.${extension}`;
}

async function createVoiceClone() {
    const apiKey = document.getElementById('elevenLabsApiKey').value.trim();
    const createButton = document.getElementById('createVoiceClone');

    if (!voiceSample) {
        setCloneStatus('Record a 10-second voice sample before creating a clone.');
        return;
    }
    if (!apiKey) {
        setCloneStatus('Enter your ElevenLabs API key to create a clone.');
        return;
    }

    createButton.disabled = true;
    setCloneStatus('Uploading your voice sample to ElevenLabs and creating the clone...');

    try {
        const formData = new FormData();
        formData.append('name', 'SyncSpeak Voice Clone');
        formData.append('files', voiceSample, getRecordingFileName());
        const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
            method: 'POST',
            headers: { 'xi-api-key': apiKey },
            body: formData
        });
        const responseText = await response.text();
        if (response.status === 400 && responseText.toLowerCase().includes('paid_plan_required')) {
            clonedVoiceId = null;
            setCloneStatus('Instant voice cloning requires a paid plan. Pro mode will use the matching ElevenLabs preset voice instead.');
            return;
        }

        let data;
        try {
            data = responseText ? JSON.parse(responseText) : {};
        } catch {
            throw new Error(`ElevenLabs returned an unreadable response (${response.status}).`);
        }

        if (!response.ok) {
            const details = data.detail || data.message || response.statusText;
            throw new Error(`ElevenLabs voice cloning failed (${response.status}): ${JSON.stringify(details).slice(0, 250)}`);
        }
        if (data.requires_verification) {
            clonedVoiceId = null;
            setCloneStatus('ElevenLabs requires voice verification before this clone can be used. Complete verification in your ElevenLabs account.');
            return;
        }
        if (!data.voice_id) throw new Error('ElevenLabs did not return a voice ID.');

        clonedVoiceId = data.voice_id;
        setCloneStatus('Voice clone created and ready. Select “Clone My Real Voice” to use it.');
    } catch (error) {
        console.error('ElevenLabs voice cloning error:', error);
        setCloneStatus(error.message);
    } finally {
        updateCloneButtonState();
    }
}

function initializeVoiceCloning() {
    document.getElementById('recordVoiceSample').addEventListener('click', recordVoiceSample);
    document.getElementById('createVoiceClone').addEventListener('click', createVoiceClone);
    document.getElementById('elevenLabsApiKey').addEventListener('input', updateCloneButtonState);
}

function initializeAudioOutputRouting() {
    document.getElementById('audioOutputDevice').addEventListener('change', applySelectedAudioOutput);
    document.getElementById('refreshAudioDevices').addEventListener('click', refreshAudioOutputDevices);
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
        navigator.mediaDevices.addEventListener('devicechange', refreshAudioOutputDevices);
    }
    refreshAudioOutputDevices();
}

const platformAudioRoutingGuide = 'Audio routing: choose your virtual cable playback device (for example, “CABLE Input”) in SyncSpeak, then choose its matching recording device (for example, “CABLE Output”) as the call microphone. Use headphones for call speakers to avoid echo. Standard browser speech follows the system default output; set the virtual cable as the system default to route that voice.';
const communicationPlatforms = {
    instagram: {
        url: 'https://www.instagram.com/direct/inbox/',
        guide: `Open Instagram Direct and start an audio/video call or send a voice note. If calling is unavailable in the web client, use the Instagram app.\n\n${platformAudioRoutingGuide}`
    },
    whatsapp: {
        url: 'https://web.whatsapp.com/',
        guide: `Open WhatsApp Web/Desktop and start a call from the desired chat. In the call's device settings, use the virtual cable recording device as the microphone and headphones as speakers.\n\n${platformAudioRoutingGuide}`
    },
    telegram: {
        url: 'https://web.telegram.org/',
        guide: `Open Telegram and start a call from a chat. If calls are unavailable in Telegram Web, use Telegram Desktop and choose the virtual cable recording device as its microphone.\n\n${platformAudioRoutingGuide}`
    },
    'google-meet': {
        url: 'https://meet.google.com/',
        guide: `Open or join a meeting. In Settings > Audio, choose the virtual cable recording device as the microphone and headphones as speakers.\n\n${platformAudioRoutingGuide}`
    },
    zoom: {
        url: 'https://app.zoom.us/wc/',
        guide: `Open or join a meeting in the Zoom web client. In Audio settings, choose the virtual cable recording device as the microphone and headphones as speakers.\n\n${platformAudioRoutingGuide}`
    },
    teams: {
        url: 'https://teams.microsoft.com/v2/',
        guide: `Open or join a meeting. In Teams device settings, choose the virtual cable recording device as the microphone and headphones as speakers.\n\n${platformAudioRoutingGuide}`
    },
    'device-audio': {
        guide: `Open the phone dialer or speaker-bridge app on your device; this page cannot start a native phone call. Connect the virtual cable's playback to your bridge and its recording endpoint to the call microphone.\n\n${platformAudioRoutingGuide}`
    },
    'device-video': {
        guide: `Open the native dialer or FaceTime on your device; this page cannot start a native video call. Configure its microphone and speaker in the device's call settings. Use a virtual cable bridge if you need to feed SyncSpeak audio into that call.\n\n${platformAudioRoutingGuide}`
    },
    'syncspeak-web-call': {
        guide: 'Use the two “I am Speaking” and “Partner is Speaking” buttons below for live translation during a call. This page does not create or join a standalone WebRTC call.'
    }
};

function updatePlatformGuide() {
    const platformId = document.getElementById('commPlatform').value;
    const launchButton = document.getElementById('launchPlatform');
    const guide = document.getElementById('platformGuide');
    const platform = communicationPlatforms[platformId];

    launchButton.disabled = !platform;
    guide.textContent = platform
        ? platform.guide
        : 'Choose a platform to see call setup and audio-routing instructions.';
}

function launchSelectedPlatform() {
    const platformId = document.getElementById('commPlatform').value;
    const platform = communicationPlatforms[platformId];
    if (!platform) return;

    if (platform.url) {
        window.open(platform.url, '_blank', 'noopener,noreferrer');
        return;
    }
    if (platformId === 'syncspeak-web-call') {
        document.querySelector('.action-buttons').scrollIntoView({ behavior: 'smooth' });
        return;
    }

    document.getElementById('platformGuide').textContent = `${platform.guide}\n\nOpen the native calling app on your device to continue.`;
}

function initializeCommunicationPlatformHub() {
    document.getElementById('commPlatform').addEventListener('change', updatePlatformGuide);
    document.getElementById('launchPlatform').addEventListener('click', launchSelectedPlatform);
    updatePlatformGuide();
}

function initializeThemeSwitcher() {
    const themeSwitcher = document.getElementById('themeSwitcher');
    const themeStatus = document.getElementById('themeStatus');
    const themes = ['midnight', 'daylight', 'emerald'];
    let savedTheme = null;

    try {
        savedTheme = window.localStorage.getItem('syncspeak-theme');
    } catch (error) {
        console.error('Could not load the saved theme:', error);
        themeStatus.textContent = 'Theme preference storage is unavailable.';
    }

    const initialTheme = themes.includes(savedTheme) ? savedTheme : 'midnight';
    document.documentElement.dataset.theme = initialTheme;
    themeSwitcher.value = initialTheme;

    themeSwitcher.addEventListener('change', () => {
        const selectedTheme = themeSwitcher.value;
        if (!themes.includes(selectedTheme)) return;

        document.documentElement.dataset.theme = selectedTheme;
        try {
            window.localStorage.setItem('syncspeak-theme', selectedTheme);
            themeStatus.textContent = '';
        } catch (error) {
            console.error('Could not save the selected theme:', error);
            themeStatus.textContent = 'Theme changed for this session, but could not be saved.';
        }
    });
}

// भाषांतर API कॉल
async function translateText(text, sourceCode, targetCode) {
    const apiHost = "api.mymemory.translated.net";
    const url = `https://${apiHost}/get?q=${encodeURIComponent(text)}&langpair=${sourceCode}|${targetCode}`;
    try {
        const response = await fetch(url);
        const data = await response.json();
        return data.responseData.translatedText || text;
    } catch (error) {
        console.error("Translation Error:", error);
        return "Translation network error. Please check internet connection.";
    }
}

// संभाषण लॉगमध्ये नोंद करणे
function addToLog(speakerRole, original, translated) {
    const logDiv = document.getElementById('conversationLog');
    const item = document.createElement('div');
    item.className = 'log-item';
    const speaker = document.createElement('strong');
    speaker.textContent = `${speakerRole}:`;
    const translation = document.createElement('span');
    translation.style.color = '#38bdf8';
    translation.textContent = `↳ ${translated}`;
    item.append(speaker, document.createTextNode(` ${original} `), document.createElement('br'), translation);
    logDiv.prepend(item);
}

function clearLog() {
    document.getElementById('conversationLog').innerHTML = '';
}

// मुख्य टू-वे संभाषण फंक्शन
function startListening(turn) {
    if (!SpeechRecognition) {
        alert("कृपया हे ॲप Microsoft Edge किंवा Google Chrome ब्राउझरमध्ये उघडा!");
        return;
    }

    const myLangData = document.getElementById('myLang').value.split('|');
    const partnerLangData = document.getElementById('partnerLang').value.split('|');

    const btnMy = document.getElementById('btnMyTurn');
    const btnPartner = document.getElementById('btnPartnerTurn');

    let listenLocale, srcCode, targetCode, speakLocale, roleLabel;

    if (turn === 'user') {
        listenLocale = myLangData[0];
        srcCode = myLangData[1];
        targetCode = partnerLangData[1];
        speakLocale = partnerLangData[0];
        roleLabel = "You (Candidate/Freelancer)";
        btnMy.classList.add('listening');
        btnMy.innerText = "🔴 Listening to You... Speak Now";
    } else {
        listenLocale = partnerLangData[0];
        srcCode = partnerLangData[1];
        targetCode = myLangData[1];
        speakLocale = myLangData[0];
        roleLabel = "Partner (Client/Interviewer)";
        btnPartner.classList.add('listening');
        btnPartner.innerText = "🔴 Listening to Partner... Speak Now";
    }

    recognition = new SpeechRecognition();
    recognition.lang = listenLocale;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.start();

    recognition.onresult = async (event) => {
        const spokenText = event.results[0][0].transcript;
        document.getElementById('originalOutput').innerText = spokenText;
        document.getElementById('translatedOutput').innerText = "⏳ Translating...";

        const translatedText = await translateText(spokenText, srcCode, targetCode);
        document.getElementById('translatedOutput').innerText = translatedText;

        // नैसर्गिक मानवी आवाजात बोलून दाखवणे
        speakNaturalVoice(translatedText, speakLocale);
        addToLog(roleLabel, spokenText, translatedText);
    };

    recognition.onerror = (event) => {
        document.getElementById('originalOutput').innerText = "Mic Error: " + event.error + " (कृपया माइक तपासा)";
    };

    recognition.onend = () => {
        btnMy.classList.remove('listening');
        btnMy.innerText = "🎤 I am Speaking (My Language)";
        btnPartner.classList.remove('listening');
        btnPartner.innerText = "🎧 Partner is Speaking (Foreign Language)";
    };
}

initializeVoiceCloning();
initializeAudioOutputRouting();
initializeCommunicationPlatformHub();
initializeThemeSwitcher();
