(function () {
  const CLIENT_KEY = 'ck_-OkCOv7XFhef4iNYgYXRm';
  const AGENT_ID = 'v2_agt_R2R3_8XC';
  const SDK_URL = 'https://cdn.jsdelivr.net/npm/@d-id/client-sdk@3.0.10/+esm';
  const RESUME_LIMIT = 6000;
  const RESUME_PART_SIZE = 1100;

  const $ = (id) => document.getElementById(id);
  const imageInput = $('resume-image');
  const dropZone = $('drop-zone');
  const previewCard = $('preview-card');
  const previewImage = $('resume-preview');
  const fileName = $('file-name');
  const fileSize = $('file-size');
  const removeButton = $('remove-image');
  const readButton = $('read-image');
  const resumeText = $('resume-text');
  const roleInput = $('target-role');
  const ocrStatus = $('ocr-status');
  const analyzeButton = $('analyze-resume');
  const feedbackPanel = $('feedback-panel');
  const feedbackCopy = $('feedback-copy');

  const connectButton = $('connect-coach');
  const micButton = $('mic-button');
  const micHelp = $('mic-help');
  const chatForm = $('chat-form');
  const chatInput = $('chat-input');
  const sendButton = $('send-chat');
  const chatLog = $('chat-log');
  const emptyChat = $('empty-chat');
  const video = $('coach-video');
  const videoPlaceholder = $('video-placeholder');
  const connectionStatus = $('connection-status');
  const connectionIndicator = document.querySelector('.video-status');

  let selectedFile = null;
  let objectUrl = null;
  let agentManager = null;
  let connectPromise = null;
  let answerWaiter = null;
  let quietResumeReview = false;
  let microphoneStream = null;
  let agentStream = null;
  const renderedMessages = new Map();

  function setOcrStatus(message) {
    ocrStatus.textContent = message;
  }

  function formatBytes(bytes) {
    return bytes < 1024 * 1024
      ? Math.max(1, Math.round(bytes / 1024)) + ' KB'
      : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function clearPreviewUrl() {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  function updateAnalyzeButton() {
    analyzeButton.disabled = !resumeText.value.trim() || resumeText.value.length > RESUME_LIMIT || analyzeButton.dataset.busy === 'true';
  }

  function useFile(file) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setOcrStatus('Please choose a PNG, JPG, or WEBP image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setOcrStatus('That image is over 8 MB. Choose a smaller image.');
      return;
    }
    clearPreviewUrl();
    selectedFile = file;
    resumeText.value = '';
    objectUrl = URL.createObjectURL(file);
    previewImage.src = objectUrl;
    fileName.textContent = file.name;
    fileSize.textContent = formatBytes(file.size);
    previewCard.hidden = false;
    readButton.disabled = false;
    updateAnalyzeButton();
    setOcrStatus('Image ready. Select “Read resume text” to continue.');
  }

  function setConnectionState(state, reason) {
    const names = {
      new: 'Not connected yet',
      connecting: 'Connecting to your coach…',
      connected: 'Your coach is here',
      completed: 'Session complete',
      disconnecting: 'Ending session…',
      disconnected: reason === 'inactivity' ? 'Session ended after inactivity' : 'Session disconnected',
      closed: 'Session closed',
      fail: 'Could not connect to the coach'
    };
    connectionStatus.textContent = names[state] || 'Coach status: ' + state;
    connectionIndicator.classList.toggle('connected', state === 'connected');
    connectionIndicator.classList.toggle('error', state === 'fail');
    const connected = state === 'connected';
    connectButton.disabled = state === 'connecting' || state === 'disconnecting';
    connectButton.innerHTML = connected
      ? 'Connected <span aria-hidden="true">✓</span>'
      : 'Connect coach <span aria-hidden="true">↗</span>';
    chatInput.disabled = !connected;
    sendButton.disabled = !connected;
    if (connected) {
      micHelp.textContent = agentManager && agentManager.agent.avatar && agentManager.agent.avatar.type === 'expressive'
        ? 'You can speak with your coach or type an answer below.'
        : 'Voice input is not enabled for this agent. Type your answer below.';
    }
  }

  function renderMessage(message) {
    if (!message || !message.id || typeof message.content !== 'string') return null;
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    let bubble = renderedMessages.get(message.id);
    if (!bubble) {
      if (emptyChat) emptyChat.hidden = true;
      bubble = document.createElement('div');
      bubble.className = 'chat-message ' + role;
      bubble.setAttribute('data-message-id', message.id);
      chatLog.appendChild(bubble);
      renderedMessages.set(message.id, bubble);
    }
    bubble.textContent = message.content;
    chatLog.scrollTop = chatLog.scrollHeight;
    return bubble;
  }

  function handleNewMessages(messages, type) {
    const latest = messages && messages[messages.length - 1];
    if (!latest) return;
    if (!quietResumeReview) renderMessage(latest);
    if (type === 'answer' && latest.role === 'assistant' && answerWaiter) {
      const waiter = answerWaiter;
      answerWaiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve(latest.content || 'The coach replied without text.');
    }
  }

  async function ensureConnected() {
    if (connectPromise) return connectPromise;
    if (agentManager && agentManager.getConnectionState() === 'connected') return;

    connectPromise = (async function () {
      setConnectionState('connecting');
      if (!agentManager) {
        const sdk = await import(SDK_URL);
        agentManager = await sdk.createAgentManager(AGENT_ID, {
          auth: { type: 'key', clientKey: CLIENT_KEY },
          callbacks: {
            onSrcObjectReady(stream) {
              agentStream = stream;
              video.src = '';
              video.srcObject = stream;
              video.hidden = false;
              videoPlaceholder.hidden = true;
              video.play().catch(function () {});
            },
            onVideoStateChange(state) {
              if (state === 'STOP') {
                video.srcObject = null;
                video.src = agentManager && agentManager.agent.idle_video ? agentManager.agent.idle_video : '';
              } else {
                video.src = '';
                if (agentStream) video.srcObject = agentStream;
              }
            },
            onConnectionStateChange(state, reason) {
              setConnectionState(state, reason);
              if (state === 'disconnected' || state === 'closed' || state === 'fail') {
                video.srcObject = null;
                video.removeAttribute('src');
                video.load();
                video.hidden = true;
                videoPlaceholder.hidden = false;
              }
            },
            onNewMessage: handleNewMessages,
            onError(error) {
              connectionStatus.textContent = error && error.message
                ? 'Coach connection issue: ' + error.message
                : 'The coach had a connection issue. Try again.';
              connectionIndicator.classList.add('error');
            }
          }
        });
      }
      await agentManager.connect();
      setConnectionState(agentManager.getConnectionState());
      if (agentManager.agent.avatar && agentManager.agent.avatar.type === 'expressive') {
        micButton.disabled = false;
      } else {
        micButton.disabled = true;
        micHelp.textContent = 'Voice input is not enabled for this agent. Type your answer below.';
      }
    })();

    try {
      await connectPromise;
    } catch (error) {
      setConnectionState('fail');
      connectionStatus.textContent = 'Could not connect. Check D-ID access for this website and try again.';
      connectButton.disabled = false;
      console.error('D-ID connection failed:', error);
      throw error;
    } finally {
      connectPromise = null;
    }
  }

  function askCoachAndWait(message) {
    if (!agentManager || agentManager.getConnectionState() !== 'connected') {
      return Promise.reject(new Error('Connect to the coach before sending a message.'));
    }
    if (answerWaiter) return Promise.reject(new Error('The coach is still responding.'));

    const answerPromise = new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        answerWaiter = null;
        reject(new Error('The coach did not finish responding in time.'));
      }, 120000);
      answerWaiter = { resolve, reject, timer };
    });

    return agentManager.chat(message).then(function () {
      return answerPromise;
    }).catch(function (error) {
      if (answerWaiter) {
        clearTimeout(answerWaiter.timer);
        answerWaiter = null;
      }
      throw error;
    });
  }

  connectButton.addEventListener('click', function () {
    ensureConnected().catch(function () {});
  });

  chatForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message || message.length >= 2000 || sendButton.disabled) return;
    sendButton.disabled = true;
    chatInput.disabled = true;
    chatInput.value = '';
    try {
      await askCoachAndWait(message);
    } catch (error) {
      console.error('D-ID message failed:', error);
      connectionStatus.textContent = 'Message not sent. Try again when your coach is connected.';
      connectionIndicator.classList.add('error');
    } finally {
      const connected = agentManager && agentManager.getConnectionState() === 'connected';
      chatInput.disabled = !connected;
      sendButton.disabled = !connected;
      if (connected) chatInput.focus();
    }
  });

  micButton.addEventListener('click', async function () {
    if (!agentManager || agentManager.getConnectionState() !== 'connected') return;
    if (microphoneStream) {
      try {
        await agentManager.unpublishMicrophoneStream();
      } catch (error) {
        console.error('Could not stop microphone:', error);
      }
      microphoneStream.getTracks().forEach((track) => track.stop());
      microphoneStream = null;
      micButton.classList.remove('active');
      micButton.innerHTML = '<span aria-hidden="true">●</span> Enable mic';
      micHelp.textContent = 'Microphone off. You can keep typing or turn it back on.';
      return;
    }
    try {
      microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      await agentManager.publishMicrophoneStream(microphoneStream);
      micButton.classList.add('active');
      micButton.innerHTML = '<span aria-hidden="true">●</span> Mute mic';
      micHelp.textContent = 'Microphone on. Speak naturally, or mute it at any time.';
    } catch (error) {
      if (microphoneStream) microphoneStream.getTracks().forEach((track) => track.stop());
      microphoneStream = null;
      micHelp.textContent = 'Microphone unavailable. Check browser permission or type your answer.';
      console.error('Microphone setup failed:', error);
    }
  });

  imageInput.addEventListener('change', function () {
    useFile(imageInput.files && imageInput.files[0]);
  });

  ['dragenter', 'dragover'].forEach(function (eventName) {
    dropZone.addEventListener(eventName, function (event) {
      event.preventDefault();
      dropZone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach(function (eventName) {
    dropZone.addEventListener(eventName, function (event) {
      event.preventDefault();
      dropZone.classList.remove('drag-over');
    });
  });
  dropZone.addEventListener('drop', function (event) {
    const file = event.dataTransfer && event.dataTransfer.files[0];
    if (file) useFile(file);
  });

  removeButton.addEventListener('click', function () {
    selectedFile = null;
    imageInput.value = '';
    previewCard.hidden = true;
    previewImage.removeAttribute('src');
    resumeText.value = '';
    readButton.disabled = true;
    clearPreviewUrl();
    updateAnalyzeButton();
    setOcrStatus('Image removed. Choose another image when you are ready.');
  });

  readButton.addEventListener('click', async function () {
    if (!selectedFile) return;
    if (!window.Tesseract) {
      setOcrStatus('The text reader did not load. Refresh the page and try again.');
      return;
    }
    readButton.disabled = true;
    resumeText.value = '';
    setOcrStatus('Preparing the text reader…');
    let worker;
    try {
      worker = await window.Tesseract.createWorker('eng', 1, {
        logger(message) {
          if (message.status === 'recognizing text') {
            setOcrStatus('Reading image… ' + Math.round((message.progress || 0) * 100) + '%');
          } else if (message.status === 'loading language traineddata') {
            setOcrStatus('Loading English text support…');
          }
        }
      });
      const result = await worker.recognize(selectedFile);
      const text = (result.data.text || '').trim();
      resumeText.value = text;
      updateAnalyzeButton();
      if (text) {
        setOcrStatus(text.length > RESUME_LIMIT
          ? 'Text found. Shorten it to 6,000 characters, then review it before analysis.'
          : 'Text found. Review and correct it before asking the AI coach for suggestions.');
      } else {
        setOcrStatus('No text was found. Try a sharper, brighter image.');
      }
    } catch (error) {
      setOcrStatus('Could not read this image. Try a clear JPG or PNG, or paste your resume text below.');
      console.error('Resume image reading failed:', error);
    } finally {
      if (worker) await worker.terminate();
      readButton.disabled = !selectedFile;
    }
  });

  resumeText.addEventListener('input', function () {
    updateAnalyzeButton();
    if (resumeText.value.length > RESUME_LIMIT) {
      setOcrStatus('Shorten the resume to 6,000 characters before sending it to the AI coach.');
    }
  });

  function splitResume(text, maxLength) {
    const parts = [];
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + maxLength, text.length);
      if (end < text.length) {
        const lineBreak = text.lastIndexOf('\n', end);
        const wordBreak = text.lastIndexOf(' ', end);
        const bestBreak = lineBreak > start + 450 ? lineBreak : wordBreak;
        if (bestBreak > start + 450) end = bestBreak;
      }
      parts.push(text.slice(start, end).trim());
      start = end;
    }
    return parts.filter(Boolean);
  }

  analyzeButton.addEventListener('click', async function () {
    const text = resumeText.value.trim();
    if (!text) return;
    if (text.length > RESUME_LIMIT) {
      setOcrStatus('Shorten the resume to 6,000 characters before sending it to the AI coach.');
      return;
    }

    analyzeButton.dataset.busy = 'true';
    analyzeButton.disabled = true;
    readButton.disabled = true;
    feedbackPanel.hidden = false;
    feedbackCopy.textContent = 'Connecting to the AI coach…';
    feedbackPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      await ensureConnected();
      const parts = splitResume(text, RESUME_PART_SIZE);
      const role = roleInput.value.trim() || 'a student or entry-level role';
      quietResumeReview = true;
      let finalAnswer = '';

      for (let index = 0; index < parts.length; index += 1) {
        const partNumber = index + 1;
        const isFinal = partNumber === parts.length;
        setOcrStatus('Reviewing with the AI coach… part ' + partNumber + ' of ' + parts.length + '.');
        let prompt;
        if (isFinal) {
          prompt = 'This is the final part (' + partNumber + ' of ' + parts.length + ') of my resume. Review the full resume shared in our conversation for the target role: ' + role + '. Give me useful, concise feedback in five labeled sections: strengths; the three highest-priority improvements; fit for the target role; formatting and ATS readability; and two sample bullet rewrites using only facts from my resume. Be specific, encouraging, and honest. Do not invent achievements, numbers, skills, or experience. Do not repeat private contact information. Final resume text part: ' + parts[index];
        } else {
          prompt = 'I am sharing resume text for a review. This is part ' + partNumber + ' of ' + parts.length + '. Keep it as context for the next part. Do not review it yet; reply only that you received this part. Resume text: ' + parts[index];
        }
        finalAnswer = await askCoachAndWait(prompt);
      }

      feedbackCopy.textContent = finalAnswer || 'The AI coach finished, but did not return written suggestions. Please try again.';
      setOcrStatus('Review complete. Your suggestions are ready below.');
      feedbackPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (error) {
      feedbackCopy.textContent = 'The review could not be completed. Check your connection to D-ID and try again.';
      setOcrStatus('The AI review did not complete. Your resume text is still here so you can try again.');
      console.error('Resume analysis failed:', error);
    } finally {
      quietResumeReview = false;
      delete analyzeButton.dataset.busy;
      updateAnalyzeButton();
      readButton.disabled = !selectedFile;
    }
  });

  function stopMicrophone() {
    if (!microphoneStream) return;
    if (agentManager) agentManager.unpublishMicrophoneStream().catch(function () {});
    microphoneStream.getTracks().forEach((track) => track.stop());
    microphoneStream = null;
  }

  window.addEventListener('pagehide', function () {
    clearPreviewUrl();
    stopMicrophone();
    if (agentManager) agentManager.disconnect().catch(function () {});
  });

  updateAnalyzeButton();
})();

