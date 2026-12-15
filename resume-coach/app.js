(function () {
  const CLIENT_KEY = 'ck_DIbv1nRL3kwV4_chhbGzo';
  const AGENT_ID = 'v2_agt_C8oXYQA-';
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
  const resumeConnectButton = $('resume-connect-coach');
  const RESUME_ELEMENTS = {
    video: $('resume-coach-video'),
    placeholder: $('resume-video-placeholder'),
    status: $('resume-connection-status'),
    statusPill: $('resume-video-status'),
    connectButton: resumeConnectButton,
    buttonText: 'Connect resume coach'
  };
  let interviewMicStream = null;
  let selectedFile = null;
  let objectUrl = null;
  let resumeReviewStarted = false;
  let activeCoachKey = null;
  let coachSwitchQueue = Promise.resolve();

  function activateCoach(key) {
    const switchTask = coachSwitchQueue.then(async function () {
      const otherCoach = key === 'interview' ? resumeCoach : interviewCoach;
      if (otherCoach) await otherCoach.close();
      activeCoachKey = key;
    });
    coachSwitchQueue = switchTask.catch(function () {});
    return switchTask;
  }

  function formatBytes(bytes) {
    return bytes < 1024 * 1024
      ? Math.max(1, Math.round(bytes / 1024)) + ' KB'
      : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function setOcrStatus(message) {
    ocrStatus.textContent = message;
  }

  function clearPreviewUrl() {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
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

  function updateAnalyzeButton() {
    analyzeButton.disabled = !resumeText.value.trim() || resumeText.value.length > RESUME_LIMIT || analyzeButton.dataset.busy === 'true';
  }

  function createCoach(elements, options) {
    let manager = null;
    let managerGeneration = 0;
    let connectPromise = null;
    let activationPending = false;
    let answerWaiter = null;
    let videoStream = null;
    const renderedMessages = new Map();
    const showTranscript = Boolean(elements.chatLog);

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
      elements.status.textContent = names[state] || 'Coach status: ' + state;
      elements.statusPill.classList.toggle('connected', state === 'connected');
      elements.statusPill.classList.toggle('error', state === 'fail');
      elements.connectButton.disabled = state === 'connecting' || state === 'disconnecting';
      elements.connectButton.innerHTML = state === 'connected'
        ? 'Connected <span aria-hidden="true">✓</span>'
        : (elements.buttonText || 'Connect coach') + ' <span aria-hidden="true">↗</span>';
      if (elements.chatInput && elements.sendButton) {
        elements.chatInput.disabled = state !== 'connected';
        elements.sendButton.disabled = state !== 'connected';
      }
    }

    function renderMessage(message) {
      if (!message || !message.id || typeof message.content !== 'string') return;
      const role = message.role === 'assistant' ? 'assistant' : 'user';
      let bubble = renderedMessages.get(message.id);
      if (!bubble) {
        if (elements.emptyChat) elements.emptyChat.hidden = true;
        bubble = document.createElement('div');
        bubble.className = 'chat-message ' + role;
        bubble.setAttribute('data-message-id', message.id);
        elements.chatLog.appendChild(bubble);
        renderedMessages.set(message.id, bubble);
      }
      bubble.textContent = message.content;
      elements.chatLog.scrollTop = elements.chatLog.scrollHeight;
    }

    function handleNewMessages(messages, type) {
      const latest = messages && messages[messages.length - 1];
      if (!latest) return;
      if (showTranscript) renderMessage(latest);
      if (type === 'answer' && latest.role === 'assistant' && answerWaiter) {
        const waiter = answerWaiter;
        answerWaiter = null;
        clearTimeout(waiter.timer);
        waiter.resolve(latest.content || 'The coach replied without text.');
      }
    }

    async function connect() {
      if (connectPromise) return connectPromise;
      if (manager && manager.getConnectionState() === 'connected' && activeCoachKey === options.key) return;

      connectPromise = (async function () {
        setConnectionState('connecting');
        activationPending = true;
        try {
          await activateCoach(options.key);
        } finally {
          activationPending = false;
        }
        if (manager && manager.getConnectionState() === 'connected') {
          await manager.disconnect();
        }
        if (!manager) {
          const sdk = await import(SDK_URL);
          const thisGeneration = ++managerGeneration;
          const isCurrentManager = () => thisGeneration === managerGeneration;
          manager = await sdk.createAgentManager(AGENT_ID, {
            auth: { type: 'key', clientKey: CLIENT_KEY },
            callbacks: {
              onSrcObjectReady(stream) {
                if (!isCurrentManager()) return;
                videoStream = stream;
                elements.video.src = '';
                elements.video.srcObject = stream;
                elements.video.hidden = false;
                elements.placeholder.hidden = true;
                elements.video.play().catch(function () {});
              },
              onVideoStateChange(state) {
                if (!isCurrentManager()) return;
                if (state === 'STOP') {
                  elements.video.srcObject = null;
                  elements.video.src = manager && manager.agent.idle_video ? manager.agent.idle_video : '';
                } else {
                  elements.video.src = '';
                  if (videoStream) elements.video.srcObject = videoStream;
                }
              },
              onConnectionStateChange(state, reason) {
                if (!isCurrentManager()) return;
                setConnectionState(state, reason);
                if (state === 'disconnected' || state === 'closed' || state === 'fail') {
                  elements.video.srcObject = null;
                  elements.video.removeAttribute('src');
                  elements.video.load();
                  elements.video.hidden = true;
                  elements.placeholder.hidden = false;
                }
              },
              onNewMessage(messages, type) {
                if (isCurrentManager()) handleNewMessages(messages, type);
              },
              onError(error) {
                if (!isCurrentManager()) return;
                elements.status.textContent = error && error.message
                  ? 'Coach connection issue: ' + error.message
                  : 'The coach had a connection issue. Try again.';
                elements.statusPill.classList.add('error');
              }
            }
          });
        }
        await manager.connect();
        setConnectionState(manager.getConnectionState());
        if (elements.micButton) {
          const expressive = manager.agent.avatar && manager.agent.avatar.type === 'expressive';
          elements.micButton.disabled = !expressive;
          if (!expressive && elements.micHelp) {
            elements.micHelp.textContent = 'Voice input is not enabled for this agent. Type your answer below.';
          }
        }
      })();

      try {
        await connectPromise;
      } catch (error) {
        setConnectionState('fail');
        elements.status.textContent = 'Could not connect. Check D-ID access for this website and try again.';
        elements.connectButton.disabled = false;
        console.error('D-ID connection failed:', error);
        throw error;
      } finally {
        connectPromise = null;
      }
    }

    async function ask(message) {
      if (!manager || manager.getConnectionState() !== 'connected') {
        throw new Error('Connect to the coach before sending a message.');
      }
      if (answerWaiter) throw new Error('The coach is still responding.');

      const answerPromise = new Promise(function (resolve, reject) {
        const timer = setTimeout(function () {
          answerWaiter = null;
          reject(new Error('The coach did not finish responding in time.'));
        }, 120000);
        answerWaiter = { resolve, reject, timer };
      });

      try {
        await manager.chat(message);
        return await answerPromise;
      } catch (error) {
        if (answerWaiter) {
          clearTimeout(answerWaiter.timer);
          answerWaiter = null;
        }
        throw error;
      }
    }

    async function restart() {
      await close();
      await connect();
    }

    async function close() {
      if (connectPromise && !activationPending) {
        try {
          await connectPromise;
        } catch (error) {
          // The session can still be switched away from when connection failed.
        }
      }
      if (answerWaiter) {
        const waiter = answerWaiter;
        answerWaiter = null;
        clearTimeout(waiter.timer);
        waiter.reject(new Error('The coach session was closed.'));
      }
      if (options.onClose) await options.onClose(manager);
      if (manager) {
        const state = manager.getConnectionState();
        if (state !== 'new' && state !== 'disconnected' && state !== 'closed') {
          await manager.disconnect().catch(function () {});
        }
      }
      managerGeneration += 1;
      manager = null;
      videoStream = null;
      if (elements.chatInput && elements.sendButton) {
        elements.chatInput.disabled = true;
        elements.sendButton.disabled = true;
      }
      if (showTranscript) {
        elements.chatLog.replaceChildren(elements.emptyChat);
        elements.emptyChat.hidden = false;
        renderedMessages.clear();
      }
      if (activeCoachKey === options.key) activeCoachKey = null;
    }

    function getManager() {
      return manager;
    }

    elements.connectButton.addEventListener('click', function () {
      connect().catch(function () {});
    });

    return { connect, ask, restart, close, getManager };
  }

  const interviewCoach = createCoach({
    video: $('coach-video'),
    placeholder: $('video-placeholder'),
    status: $('connection-status'),
    statusPill: document.querySelector('#interview .video-status'),
    connectButton,
    buttonText: 'Connect coach',
    chatLog,
    emptyChat,
    micButton,
    micHelp
  }, {
    key: 'interview',
    onClose: stopInterviewMicrophone
  });

  const resumeCoach = createCoach(RESUME_ELEMENTS, { key: 'resume' });

  chatForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message || message.length >= 2000 || sendButton.disabled) return;
    sendButton.disabled = true;
    chatInput.disabled = true;
    chatInput.value = '';
    try {
      await interviewCoach.ask(message);
    } catch (error) {
      console.error('D-ID message failed:', error);
      if (activeCoachKey === 'interview') {
        $('connection-status').textContent = 'Message not sent. Try again when your coach is connected.';
        document.querySelector('#interview .video-status').classList.add('error');
      }
    } finally {
      const manager = interviewCoach.getManager();
      const connected = manager && manager.getConnectionState() === 'connected';
      chatInput.disabled = !connected;
      sendButton.disabled = !connected;
      if (connected) chatInput.focus();
    }
  });

  micButton.addEventListener('click', async function () {
    const manager = interviewCoach.getManager();
    if (!manager || manager.getConnectionState() !== 'connected') return;
    if (interviewMicStream) {
      try {
        await manager.unpublishMicrophoneStream();
      } catch (error) {
        console.error('Could not stop microphone:', error);
      }
      interviewMicStream.getTracks().forEach((track) => track.stop());
      interviewMicStream = null;
      micButton.classList.remove('active');
      micButton.innerHTML = '<span aria-hidden="true">●</span> Enable mic';
      micHelp.textContent = 'Microphone off. You can keep typing or turn it back on.';
      return;
    }
    try {
      interviewMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      await manager.publishMicrophoneStream(interviewMicStream);
      micButton.classList.add('active');
      micButton.innerHTML = '<span aria-hidden="true">●</span> Mute mic';
      micHelp.textContent = 'Microphone on. Speak naturally, or mute it at any time.';
    } catch (error) {
      if (interviewMicStream) interviewMicStream.getTracks().forEach((track) => track.stop());
      interviewMicStream = null;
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
    feedbackCopy.textContent = 'Connecting to your separate resume coach…';
    feedbackPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      if (resumeReviewStarted) await resumeCoach.restart();
      else await resumeCoach.connect();
      const parts = splitResume(text, RESUME_PART_SIZE);
      const role = roleInput.value.trim() || 'a student or entry-level role';
      let finalAnswer = '';

      for (let index = 0; index < parts.length; index += 1) {
        const partNumber = index + 1;
        const isFinal = partNumber === parts.length;
        setOcrStatus('Reviewing with your separate AI coach… part ' + partNumber + ' of ' + parts.length + '.');
        let prompt;
        if (isFinal) {
          prompt = 'This is the final part (' + partNumber + ' of ' + parts.length + ') of my resume. Review the full resume shared in this conversation for the target role: ' + role + '. Give concise feedback in five labeled sections: strengths; the three highest-priority improvements; fit for the target role; formatting and ATS readability; and two sample bullet rewrites using only facts from my resume. Be specific, encouraging, and honest. Do not invent achievements, numbers, skills, or experience. Do not repeat private contact information. Final resume text part: ' + parts[index];
        } else {
          prompt = 'I am sharing resume text for a review. This is part ' + partNumber + ' of ' + parts.length + '. Keep it as context for the next part. Do not review it yet; reply only that you received this part. Resume text: ' + parts[index];
        }
        resumeReviewStarted = true;
        finalAnswer = await resumeCoach.ask(prompt);
      }

      feedbackCopy.textContent = finalAnswer || 'The AI coach finished, but did not return written suggestions. Please try again.';
      setOcrStatus('Review complete. Your suggestions are ready below.');
      feedbackPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (error) {
      feedbackCopy.textContent = 'The review could not be completed. Check your connection to D-ID and try again.';
      setOcrStatus('The AI review did not complete. Your resume text is still here so you can try again.');
      console.error('Resume analysis failed:', error);
    } finally {
      delete analyzeButton.dataset.busy;
      updateAnalyzeButton();
      readButton.disabled = !selectedFile;
    }
  });

  async function stopInterviewMicrophone() {
    if (!interviewMicStream) return;
    const manager = interviewCoach.getManager();
    if (manager) await manager.unpublishMicrophoneStream().catch(function () {});
    interviewMicStream.getTracks().forEach((track) => track.stop());
    interviewMicStream = null;
    micButton.classList.remove('active');
    micButton.innerHTML = '<span aria-hidden="true">●</span> Enable mic';
    micButton.disabled = true;
    micHelp.textContent = 'Use your voice if supported, or type your answer below.';
  }

  window.addEventListener('pagehide', function () {
    clearPreviewUrl();
    stopInterviewMicrophone().catch(function () {});
    const interviewManager = interviewCoach.getManager();
    const resumeManager = resumeCoach.getManager();
    if (interviewManager) interviewManager.disconnect().catch(function () {});
    if (resumeManager) resumeManager.disconnect().catch(function () {});
  });

  updateAnalyzeButton();
})();

