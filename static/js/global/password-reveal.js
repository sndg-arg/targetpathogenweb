/* Password fields get an eye button that shows or hides what was typed
 * (.tp-password in ui-system.css). Phones have no native reveal; Edge's own
 * is hidden so there is only one. Every password field on every page. */
(function () {
    "use strict";

    var EYE = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M1.333 8s2.424-4 6.667-4 6.667 4 6.667 4-2.424 4-6.667 4S1.333 8 1.333 8Z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="2.167" stroke="currentColor" stroke-width="1.4"/></svg>';
    var EYE_OFF = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6.651 4.313A7.53 7.53 0 0 1 8 4c4.243 0 6.667 4 6.667 4a11.82 11.82 0 0 1-1.762 2.251" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.319 5.572C2.423 6.752 1.333 8 1.333 8s2.424 4 6.667 4a7.1 7.1 0 0 0 2.149-.319" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.587 6.587a2 2 0 0 0 2.826 2.826" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="m2 2 12 12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    function enhance(input) {
        if (input.dataset.tpReveal) return;
        input.dataset.tpReveal = "1";

        var wrap = document.createElement("span");
        wrap.className = "tp-password";
        input.parentNode.insertBefore(wrap, input);
        wrap.appendChild(input);

        var button = document.createElement("button");
        button.type = "button";
        button.className = "tp-password-toggle";
        button.setAttribute("aria-label", "Show password");
        button.setAttribute("aria-pressed", "false");
        button.innerHTML = EYE;
        button.addEventListener("click", function () {
            var show = input.type === "password";
            input.type = show ? "text" : "password";
            button.setAttribute("aria-pressed", String(show));
            button.setAttribute("aria-label", show ? "Hide password" : "Show password");
            button.innerHTML = show ? EYE_OFF : EYE;
            input.focus();
        });
        wrap.appendChild(button);
    }

    function scan() {
        document.querySelectorAll('input[type="password"]').forEach(enhance);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", scan);
    } else {
        scan();
    }
}());
