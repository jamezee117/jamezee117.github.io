(function () {
  const imageInput = document.getElementById('resume-image');
  const dropZone = document.getElementById('drop-zone');
  const previewCard = document.getElementById('preview-card');
  const previewImage = document.getElementById('resume-preview');
  const fileName = document.getElementById('file-name');
  const fileSize = document.getElementById('file-size');
  const removeButton = document.getElementById('remove-image');
  const readButton = document.getElementById('read-image');
  const copyButton = document.getElementById('copy-resume');
  const resumeText = document.getElementById('resume-text');
  const status = document.getElementById('ocr-status');
  let selectedFile = null;
  let objectUrl = null;

  function setStatus(message) {
    status.textContent = message;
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

  function useFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Please choose a PNG, JPG, or WEBP image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setStatus('That image is over 8 MB. Choose a smaller image.');
      return;
    }
    clearPreviewUrl();
    selectedFile = file;
    resumeText.value = '';
    copyButton.disabled = true;
    objectUrl = URL.createObjectURL(file);
    previewImage.src = objectUrl;
    fileName.textContent = file.name;
    fileSize.textContent = formatBytes(file.size);
    previewCard.hidden = false;
    readButton.disabled = false;
    copyButton.disabled = !resumeText.value.trim();
    setStatus('Image ready. Select “Read resume text” to continue.');
  }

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
    copyButton.disabled = true;
    readButton.disabled = true;
    clearPreviewUrl();
    setStatus('Image removed. Choose another image when you are ready.');
  });

  readButton.addEventListener('click', async function () {
    if (!selectedFile) return;
    if (!window.Tesseract) {
      setStatus('The text reader did not load. Refresh the page and try again.');
      return;
    }
    readButton.disabled = true;
    copyButton.disabled = true;
    resumeText.value = '';
    setStatus('Preparing the text reader…');
    let worker;
    try {
      worker = await window.Tesseract.createWorker('eng', 1, {
        logger: function (message) {
          if (message.status === 'recognizing text') {
            setStatus('Reading image… ' + Math.round((message.progress || 0) * 100) + '%');
          } else if (message.status === 'loading language traineddata') {
            setStatus('Loading English text support…');
          }
        }
      });
      const result = await worker.recognize(selectedFile);
      const text = (result.data.text || '').trim();
      resumeText.value = text;
      if (text) {
        copyButton.disabled = false;
        setStatus('Text found. Review and correct it before copying it into the coach chat.');
      } else {
        setStatus('No text was found. Try a sharper, brighter image.');
      }
    } catch (error) {
      setStatus('Could not read this image. Try a clear JPG or PNG, or type the key details into the coach chat.');
    } finally {
      if (worker) await worker.terminate();
      readButton.disabled = !selectedFile;
    }
  });

  resumeText.addEventListener('input', function () {
    copyButton.disabled = !resumeText.value.trim();
  });

  copyButton.addEventListener('click', async function () {
    const text = resumeText.value.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied. Paste the resume text into the D-ID coach chat.');
    } catch (error) {
      resumeText.focus();
      resumeText.select();
      const copied = document.execCommand('copy');
      setStatus(copied ? 'Copied. Paste the resume text into the D-ID coach chat.' : 'Select the text above and copy it, then paste it into the D-ID coach chat.');
    }
  });

  window.addEventListener('beforeunload', clearPreviewUrl);
})();

