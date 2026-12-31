/* ==========================================================================
   FormSnap — Shared UI, Navigation, Share Bar, Toasts & FAQ Accordion
   ========================================================================== */
(function () {
  'use strict';

  // Ensure toast container exists
  function getToastContainer() {
    let el = document.getElementById('toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast-container';
      el.className = 'toast-container';
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    return el;
  }

  function showToast(message) {
    const container = getToastContainer();
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span class="toast-dot"></span><span></span>`;
    toast.lastElementChild.textContent = message;
    container.appendChild(toast);

    setTimeout(function () {
      toast.classList.add('out');
      setTimeout(function () {
        toast.remove();
      }, 260);
    }, 2400);
  }

  window.FormSnapUI = { showToast: showToast };

  // Copy link with Clipboard API + execCommand fallback
  async function copyCurrentUrl() {
    const url = window.location.href;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('Copied! Link ready to share');
    } catch (err) {
      showToast('Copy failed — please copy the address bar URL');
    }
  }

  function shareOnWhatsApp() {
    const url = window.location.href;
    const text =
      `Format exam photos (20KB–50KB), signatures (10KB–20KB), Name & Date strips, and PDFs in seconds — 100% private, zero uploads!\n\nTry FormSnap: ${url}`;
    const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  }

  // Bind all copy & WhatsApp share triggers across page & footer
  document.querySelectorAll('[data-action="copy-link"]').forEach(function (btn) {
    btn.addEventListener('click', copyCurrentUrl);
  });

  document.querySelectorAll('[data-action="share-whatsapp"]').forEach(function (btn) {
    btn.addEventListener('click', shareOnWhatsApp);
  });

  // Footer "Share This Tool" uses Web Share API when available, else copies link
  document.querySelectorAll('[data-action="share-tool"]').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      const shareData = {
        title: document.title || 'FormSnap — Exam Photo, Signature & PDF Toolkit',
        text: 'Free, 100% local browser toolkit for exam photo resizing, signatures, Name & Date strips, and PDFs.',
        url: window.location.href
      };
      if (navigator.share) {
        try {
          await navigator.share(shareData);
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      copyCurrentUrl();
    });
  });

  // Sticky header scroll sheen
  const header = document.querySelector('.site-header');
  if (header) {
    function onScroll() {
      header.classList.toggle('scrolled', window.scrollY > 18);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // Mobile navigation toggle
  const navToggle = document.getElementById('nav-toggle');
  const mobileNav = document.getElementById('mobile-nav');
  if (navToggle && mobileNav) {
    navToggle.addEventListener('click', function () {
      const isOpen = mobileNav.classList.toggle('open');
      navToggle.setAttribute('aria-expanded', String(isOpen));
    });
    mobileNav.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () {
        mobileNav.classList.remove('open');
        navToggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Subtle specular radial light follow inside frosted-glass cards
  document.querySelectorAll('.glass-card').forEach(function (card) {
    card.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      const rect = card.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      card.style.setProperty('--mx', `${x.toFixed(1)}%`);
      card.style.setProperty('--my', `${y.toFixed(1)}%`);
    }, { passive: true });
  });

  // FAQ Accordion
  document.querySelectorAll('.faq-item').forEach(function (item) {
    const trigger = item.querySelector('.faq-trigger');
    if (!trigger) return;
    trigger.addEventListener('click', function () {
      const willOpen = !item.classList.contains('open');
      document.querySelectorAll('.faq-item.open').forEach(function (other) {
        if (other !== item) {
          other.classList.remove('open');
          const ot = other.querySelector('.faq-trigger');
          if (ot) ot.setAttribute('aria-expanded', 'false');
        }
      });
      item.classList.toggle('open', willOpen);
      trigger.setAttribute('aria-expanded', String(willOpen));
    });
  });

  // Contact form handler (on contact.html)
  const contactForm = document.getElementById('contact-form');
  if (contactForm) {
    contactForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const name = (document.getElementById('contact-name')?.value || '').trim();
      const email = (document.getElementById('contact-email')?.value || '').trim();
      const message = (document.getElementById('contact-message')?.value || '').trim();
      if (!name || !email || !message) {
        showToast('Please fill in all required fields');
        return;
      }
      const alertBox = document.getElementById('contact-success');
      if (alertBox) {
        alertBox.classList.add('show');
        alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      contactForm.reset();
      showToast('Message received! We will reply soon.');
    });
  }
})();
