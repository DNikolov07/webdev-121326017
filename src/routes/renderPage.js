const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const view = file => readFileSync(join(__dirname, '../../views', file), 'utf8');
const header = view('header.html').trim();
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function renderPage(file) {
  // Compile only the fixed markup once. Never rescan substituted text for placeholders.
  const template = view(file).replace('<!-- header -->', () => header);
  return (req, res) => {
    const values = {
      displayName: req.session.displayName.replace(/[&<>"']/g, char => entities[char]),
      closeGroupCsrf: req.session.closeGroupCsrf,
      editGroupCsrf: req.session.editGroupCsrf,
      createGroupCsrf: req.session.createGroupCsrf,
      csrf: req.session.logoutCsrf,
    };
    const html = template.replace(/{{(displayName|csrf|createGroupCsrf|editGroupCsrf|closeGroupCsrf)}}/g, (_, key) => values[key]);
    return res.set('Cache-Control', 'no-store').send(html);
  };
}

module.exports = { renderPage };
