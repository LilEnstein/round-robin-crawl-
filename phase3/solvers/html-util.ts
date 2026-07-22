/** Escape HTML để guess của OCR không phá cấu trúc trang (dùng chung cho mọi Reviewer). */
export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });

/** Mở file/URL bằng ứng dụng mặc định của hệ điều hành (không chặn tiến trình). */
export function openInOs(target: string): void {
  // import động để module này không kéo child_process khi chỉ dùng escapeHtml
  import('node:child_process')
    .then(({ spawn }) => {
      try {
        if (process.platform === 'win32') {
          spawn('cmd', ['/c', 'start', '', target], { stdio: 'ignore' }).unref();
        } else if (process.platform === 'darwin') {
          spawn('open', [target], { stdio: 'ignore' }).unref();
        } else {
          spawn('xdg-open', [target], { stdio: 'ignore' }).unref();
        }
      } catch {
        /* không mở được cũng không sao — người dùng tự mở link in ở terminal */
      }
    })
    .catch(() => {});
}
