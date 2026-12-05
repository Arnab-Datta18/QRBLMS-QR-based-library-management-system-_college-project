/* Shared QRBLMS Dashboard Utilities */
(function (window) {
    'use strict';

    const COURSE_RULES = {
        Diploma: { maxSemesters: 6, departments: ['CST', 'ECE', 'EE', 'ME', 'CE'] },
        'B.Tech': { maxSemesters: 8, departments: ['CSE', 'ECE', 'EE', 'ME', 'CE', 'AIML'] },
        'M.Tech': { maxSemesters: 4, departments: ['Microelectronics and VLSI'] },
    };

    function initFlashAutoDismiss(delayMs) {
        const waitMs = typeof delayMs === 'number' ? delayMs : 4500;
        const flashMessages = document.querySelectorAll('.flash-msg');
        if (!flashMessages.length) return;
        setTimeout(function () {
            flashMessages.forEach(function (msg) {
                msg.style.transition = 'opacity 0.5s ease-out';
                msg.style.opacity = '0';
                setTimeout(function () {
                    msg.remove();
                }, 500);
            });
        }, waitMs);
    }

    function initMobileSidebar() {
        const mobileMenuToggle = document.getElementById('mobileMenuToggle');
        const sidebarCloseBtn = document.getElementById('sidebarCloseBtn');
        const sidebarNav = document.getElementById('sidebarNav');
        const sidebarBackdrop = document.getElementById('sidebarBackdrop');

        function openSidebar() {
            if (sidebarNav) sidebarNav.classList.add('show');
            if (sidebarBackdrop) sidebarBackdrop.classList.add('show');
            document.body.style.overflow = 'hidden';
        }

        function closeSidebar() {
            if (sidebarNav) sidebarNav.classList.remove('show');
            if (sidebarBackdrop) sidebarBackdrop.classList.remove('show');
            document.body.style.overflow = '';
        }

        if (mobileMenuToggle) {
            mobileMenuToggle.addEventListener('click', openSidebar);
        }
        if (sidebarCloseBtn) {
            sidebarCloseBtn.addEventListener('click', closeSidebar);
        }
        if (sidebarBackdrop) {
            sidebarBackdrop.addEventListener('click', closeSidebar);
        }
        if (sidebarNav) {
            sidebarNav.querySelectorAll('.nav-link').forEach(function (link) {
                link.addEventListener('click', function () {
                    if (window.innerWidth <= 768) {
                        closeSidebar();
                    }
                });
            });
        }
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && sidebarNav && sidebarNav.classList.contains('show')) {
                closeSidebar();
            }
        });

        return { openSidebar: openSidebar, closeSidebar: closeSidebar };
    }

    function bindCourseCascade(courseSelect, deptSelect, semSelect, options) {
        if (!courseSelect || !deptSelect || !semSelect) return;
        const opts = options || {};
        const placeholderMode = opts.mode === 'required';
        const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

        courseSelect.addEventListener('change', function () {
            const selectedCourse = this.value;
            const rule = COURSE_RULES[selectedCourse];

            if (placeholderMode) {
                deptSelect.innerHTML = '<option value="" disabled selected>Department</option>';
                semSelect.innerHTML = '<option value="" disabled selected>Semester</option>';
            } else {
                deptSelect.innerHTML = '<option value="All">All Departments</option>';
                semSelect.innerHTML = '<option value="All">All Semesters</option>';
            }

            if (rule) {
                rule.departments.forEach(function (dept) {
                    deptSelect.appendChild(new Option(dept, dept));
                });
                for (let i = 1; i <= rule.maxSemesters; i++) {
                    semSelect.appendChild(new Option(String(i), String(i)));
                }
            }

            if (onChange) {
                onChange();
            }
        });
    }

    function smartLoading(element, text) {
        if (!element) return;
        const originalText = element.innerHTML;
        const isInline = window.getComputedStyle(element).display === 'inline';
        if (!isInline) {
            element.style.width = element.offsetWidth + 'px';
        }
        element.innerHTML = '<span class="spinner-border spinner-border-sm mb-1 me-2" role="status"></span>' + text;
        element.style.pointerEvents = 'none';
        element.style.opacity = '0.8';
        setTimeout(function () {
            element.innerHTML = originalText;
            element.style.pointerEvents = 'auto';
            element.style.opacity = '1';
            if (!isInline) {
                element.style.width = 'auto';
            }
        }, 3000);
    }

    function smartLoadingBtn(btn, text) {
        if (!btn) return;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status"></span>' + text;
        btn.classList.add('disabled');
    }

    window.smartLoading = smartLoading;
    window.smartLoadingBtn = smartLoadingBtn;
    window.QRBLMSDashboard = {
        COURSE_RULES: COURSE_RULES,
        initFlashAutoDismiss: initFlashAutoDismiss,
        initMobileSidebar: initMobileSidebar,
        bindCourseCascade: bindCourseCascade,
        smartLoading: smartLoading,
        smartLoadingBtn: smartLoadingBtn,
    };

    document.addEventListener('DOMContentLoaded', function () {
        initFlashAutoDismiss();
        initMobileSidebar();
    });
})(window);
