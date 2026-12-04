const { randomBytes, createHmac, timingSafeEqual } = require('node:crypto');
const path = require('node:path');
const { forgetUser } = require('./ownership');

function isAdmin(user) {
  const ids = (process.env.ADMIN_GOOGLE_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  const emails = (process.env.ADMIN_GOOGLE_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  return Boolean(user && (ids.includes(user.id) || emails.includes(user.email.toLowerCase())));
}
module.exports = function registerAdmin(app, { db, googleAuth }) {
  const secret = randomBytes(32);
  const sign = value => createHmac('sha256', secret).update(value).digest('hex');
  const guard = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.user) return res.status(401).json({ error: 'Hãy đăng nhập Google trước.' });
    if (!isAdmin(req.user)) return res.status(403).json({ error: 'Tài khoản không có quyền quản trị.' });
    next();
  };
  app.get('/api/admin/status', (req, res) => res.json({ isAdmin: isAdmin(req.user) }));
  app.get('/admin', guard, (_req, res) => res.sendFile(path.join(__dirname, '../public/admin.html')));
  app.use('/api/admin', guard);
  const tables = ['question_sets','question_folders','questions','attempts','feedback','import_receipts'];
  const userQuery = 'SELECT u.id,u.email,u.name,' + tables.map(table => `(SELECT COUNT(*) FROM ${table} WHERE owner_id=u.id) AS ${table}`).join(',') + ' FROM users u';
  function describe(row) {
    const {id,email,name} = row;
    return {id,email,name,counts:Object.fromEntries(tables.map(table=>[table,Number(row[table])])),protected:isAdmin(row)};
  }
  async function summary(id) {
    const user = await db.prepare(userQuery+' WHERE u.id=?').get(id);
    if (!user) throw Object.assign(Error('Tài khoản không còn tồn tại. Hãy tải lại danh sách.'), { status: 409 });
    return describe(user);
  }
  app.get('/api/admin/users', async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const offset = Number(req.query.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({error:'Trang không hợp lệ.'});
    const rows = await db.prepare(userQuery+' WHERE LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ? ORDER BY u.name,u.id LIMIT 51 OFFSET ?').all('%'+search.toLowerCase()+'%', '%'+search.toLowerCase()+'%', offset);
    const users = rows.slice(0,50).map(describe);
    res.json({ users, nextOffset: rows.length > 50 ? offset + 50 : null });
  });
  app.post('/api/admin/users/preview-delete', async (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => typeof id !== 'string' || id.length > 255) || new Set(ids).size !== ids.length) return res.status(400).json({error:'Chọn từ 1 đến 20 tài khoản.'});
    const users = [];
    for (const id of ids) users.push(await summary(id));
    if (users.some(user => user.protected || user.id === req.user.id)) return res.status(403).json({error:'Không được xóa tài khoản quản trị.'});
    const payload = JSON.stringify({ admin: req.user.id, expires: Date.now()+5*60*1000, users });
    res.json({ users, token: Buffer.from(payload).toString('base64url')+'.'+sign(payload) });
  });
  app.post('/api/admin/users/delete', async (req, res) => {
    let preview;
    try {
      if (req.body?.confirmation !== 'XÓA' || typeof req.body?.token !== 'string' || req.body.token.length > 50000) throw Error();
      const [encoded, signature] = req.body.token.split('.');
      const payload = Buffer.from(encoded,'base64url').toString();
      if (!signature || signature.length !== 64 || !timingSafeEqual(Buffer.from(signature),Buffer.from(sign(payload)))) throw Error();
      preview = JSON.parse(payload);
      if (preview.admin !== req.user.id || preview.expires <= Date.now()) throw Error();
    } catch { return res.status(400).json({error:'Xác nhận không hợp lệ hoặc đã hết hạn. Hãy xem trước lại.'}); }
    // Stop this account's background document processing before removing its rows.
    for (const user of preview.users) {
      if (isAdmin(user) || user.id === req.user.id) return res.status(403).json({error:'Không được xóa tài khoản quản trị.'});
      const service = app.locals.quizAIImports;
      for (const item of service.list(user.id).tasks) {
        const task = service.get(user.id,item.id);
        service.cancel(user.id,item.id);
        await task.done;
        service.discard(user.id,item.id);
      }
    }
    await db.transaction(async () => {
      for (const user of preview.users) {
        const current = await summary(user.id);
        if (JSON.stringify(current) !== JSON.stringify(user)) throw Object.assign(Error('Dữ liệu đã thay đổi. Hãy xem trước lại trước khi xóa.'),{status:409});
      }
      for (const user of preview.users) {
        for (const table of ['attempts','questions','question_sets','question_folders','feedback','import_receipts']) await db.prepare(`DELETE FROM ${table} WHERE owner_id=?`).run(user.id);
        await db.prepare('DELETE FROM users WHERE id=?').run(user.id);
      }
    });
    for (const user of preview.users) { googleAuth.revokeUser(user.id); forgetUser(user.id); }
    console.info('Admin deletion completed', { adminId: req.user.id, userIds: preview.users.map(user => user.id) });
    res.json({deleted:preview.users.length});
  });
  app.use('/api/admin', (error, _req, res, next) => {
    if (error.status === 409) return res.status(409).json({error:error.message});
    next(error);
  });
};
