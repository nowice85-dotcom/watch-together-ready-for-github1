(() => {
  const button = document.getElementById("downloadAppBtn");
  const modal = document.getElementById("installHelp");
  const help = document.getElementById("installHelpText");
  const closeButtons = [document.getElementById("closeInstallHelp"), document.getElementById("installHelpOk")];
  let installPrompt = null;

  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = () => /android/i.test(navigator.userAgent);
  const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
  const showHelp = (html) => {
    help.innerHTML = html;
    modal.classList.remove("hidden");
  };
  const hideHelp = () => modal.classList.add("hidden");

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    showHelp("<p>تم تثبيت Watch Together بنجاح. افتح التطبيق من الشاشة الرئيسية.</p>");
  });
  closeButtons.forEach(el => el?.addEventListener("click", hideHelp));
  modal?.addEventListener("click", event => { if (event.target === modal) hideHelp(); });

  button?.addEventListener("click", async () => {
    if (isStandalone() || window.Capacitor?.isNativePlatform?.()) {
      showHelp("<p>أنت تستخدم Watch Together كتطبيق بالفعل. استمتع بالمشاهدة مع أصدقائك!</p>");
      return;
    }
    if (installPrompt && !isIOS()) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      installPrompt = null;
      if (choice?.outcome === "accepted") showHelp("<p>بدأ تثبيت التطبيق. ستجده على الشاشة الرئيسية بعد اكتمال التثبيت.</p>");
      return;
    }
    if (isIOS()) {
      showHelp("<p><strong>تثبيت التطبيق على iPhone أو iPad:</strong></p><ol><li>افتح هذا الموقع في متصفح <strong>Safari</strong>.</li><li>اضغط زر المشاركة <strong>Share</strong> أسفل الشاشة.</li><li>اختر <strong>Add to Home Screen</strong> (إضافة إلى الشاشة الرئيسية).</li><li>اضغط <strong>Add</strong>، ثم افتح Watch Together من الشاشة الرئيسية.</li></ol><p>إذا لم يظهر الخيار، تأكد أنك تستخدم Safari وليس متصفحاً داخل تطبيق آخر.</p>");
      return;
    }
    if (isAndroid()) {
      showHelp("<p><strong>تثبيت التطبيق على Android:</strong></p><ol><li>افتح الموقع باستخدام <strong>Google Chrome</strong>.</li><li>اضغط قائمة ⋮ أعلى المتصفح.</li><li>اختر <strong>Install app</strong> أو <strong>Add to Home screen</strong>.</li><li>أكد التثبيت، ثم افتح التطبيق من الشاشة الرئيسية.</li></ol><p>يجب أن يكون الموقع منشوراً باستخدام HTTPS حتى يظهر خيار التثبيت.</p>");
      return;
    }
    showHelp("<p>يمكنك تثبيت الموقع كتطبيق من قائمة المتصفح باختيار <strong>Install app</strong> أو <strong>Add to Home screen</strong>. يجب فتح الموقع عبر HTTPS.</p>");
  });
})();
