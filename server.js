require('dotenv').config();
const express = require('express');
const multer = require('multer');
const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

// ======================
// Création du dossier uploads si absent
// ======================
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// ======================
// Connexion MySQL
// ======================
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'catalogue_cosmetics_local',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// ======================
// Middlewares
// ======================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOADS_DIR));

// ======================
// Multer
// ======================
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, UPLOADS_DIR);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const uniqueName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    cb(null, uniqueName);
  }
});

function fileFilter(req, file, cb) {
  if (file.mimetype && file.mimetype.startsWith('image/')) {
    cb(null, true);
    return;
  }
  cb(new Error('Seuls les fichiers image sont autorisés.'));
}

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 8 * 1024 * 1024 }
});

// ======================
// Helpers
// ======================
function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeBoolean(value) {
  if (
    value === true ||
    value === 'true' ||
    value === '1' ||
    value === 1 ||
    value === 'on' ||
    value === 'yes'
  ) {
    return 1;
  }
  return 0;
}

function normalizePrice(value) {
  const parsed = Number(String(value || '0').replace(',', '.'));
  if (Number.isNaN(parsed) || parsed < 0) {
    return 0;
  }
  return parsed;
}

function deletePhysicalFile(relativePath) {
  if (!relativePath) return;
  const fileName = path.basename(relativePath);
  const absolutePath = path.join(UPLOADS_DIR, fileName);

  if (fs.existsSync(absolutePath)) {
    try {
      fs.unlinkSync(absolutePath);
    } catch (error) {
      console.error('Erreur suppression fichier :', error.message);
    }
  }
}

// ======================
// Routes API
// ======================

// Liste des produits
app.get('/api/products', async (req, res) => {
  try {
    const search = normalizeText(req.query.search);
    const category = normalizeText(req.query.category);
    const onlyNew = normalizeBoolean(req.query.onlyNew);
    const onlyPromo = normalizeBoolean(req.query.onlyPromo);

    let sql = `
      SELECT id, brand, name, category, size, price, stock, notes, is_new, is_promo, image_path, created_at
      FROM products
      WHERE 1 = 1
    `;
    const params = [];

    if (search) {
      sql += `
        AND (
          brand LIKE ?
          OR name LIKE ?
          OR category LIKE ?
          OR stock LIKE ?
          OR notes LIKE ?
        )
      `;
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    if (category) {
      sql += ' AND category = ? ';
      params.push(category);
    }

    if (onlyNew) {
      sql += ' AND is_new = 1 ';
    }

    if (onlyPromo) {
      sql += ' AND is_promo = 1 ';
    }

    sql += ' ORDER BY id DESC ';

    const [rows] = await pool.query(sql, params);

    const products = rows.map((row) => ({
      id: row.id,
      brand: row.brand,
      name: row.name,
      category: row.category,
      size: row.size,
      price: Number(row.price),
      stock: row.stock,
      notes: row.notes || '',
      isNew: Number(row.is_new) === 1,
      isPromo: Number(row.is_promo) === 1,
      imageUrl: row.image_path,
      createdAt: row.created_at
    }));

    res.json(products);
  } catch (error) {
    console.error('Erreur GET /api/products :', error);
    res.status(500).json({ message: 'Erreur serveur lors du chargement des produits.' });
  }
});

// Liste des catégories
app.get('/api/categories', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT DISTINCT category
      FROM products
      WHERE category IS NOT NULL AND category <> ''
      ORDER BY category ASC
    `);

    const categories = rows.map((row) => row.category);
    res.json(categories);
  } catch (error) {
    console.error('Erreur GET /api/categories :', error);
    res.status(500).json({ message: 'Erreur serveur lors du chargement des catégories.' });
  }
});

// Ajouter un produit
app.post('/api/products', upload.single('photo'), async (req, res) => {
  try {
    const brand = normalizeText(req.body.brand);
    const name = normalizeText(req.body.name);
    const category = normalizeText(req.body.category);
    const size = normalizeText(req.body.size);
    const stock = normalizeText(req.body.stock);
    const notes = normalizeText(req.body.notes);
    const isNew = normalizeBoolean(req.body.isNew);
    const isPromo = normalizeBoolean(req.body.isPromo);
    const price = normalizePrice(req.body.price);

    if (!req.file || !brand || !name || !category) {
      if (req.file) {
        deletePhysicalFile(`/uploads/${req.file.filename}`);
      }
      return res.status(400).json({ message: 'Merci de remplir la photo, la marque, le nom et la catégorie.' });
    }

    const imagePath = `/uploads/${req.file.filename}`;

    const [result] = await pool.query(
      `
        INSERT INTO products (
          brand, name, category, size, price, stock, notes, is_new, is_promo, image_path
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [brand, name, category, size, price, stock, notes, isNew, isPromo, imagePath]
    );

    res.status(201).json({
      id: result.insertId,
      brand,
      name,
      category,
      size,
      price,
      stock,
      notes,
      isNew: isNew === 1,
      isPromo: isPromo === 1,
      imageUrl: imagePath
    });
  } catch (error) {
    console.error('Erreur POST /api/products :', error);
    res.status(500).json({ message: 'Erreur serveur lors de l’ajout du produit.' });
  }
});

// Supprimer un produit
app.delete('/api/products/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!id) {
      return res.status(400).json({ message: 'ID invalide.' });
    }

    const [rows] = await pool.query(
      'SELECT image_path FROM products WHERE id = ?',
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: 'Produit introuvable.' });
    }

    const imagePath = rows[0].image_path;

    await pool.query('DELETE FROM products WHERE id = ?', [id]);
    deletePhysicalFile(imagePath);

    res.json({ message: 'Produit supprimé.' });
  } catch (error) {
    console.error('Erreur DELETE /api/products/:id :', error);
    res.status(500).json({ message: 'Erreur serveur lors de la suppression.' });
  }
});

// Vider toute la liste
app.delete('/api/products', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT image_path FROM products');

    for (const row of rows) {
      deletePhysicalFile(row.image_path);
    }

    await pool.query('DELETE FROM products');

    res.json({ message: 'Liste vidée.' });
  } catch (error) {
    console.error('Erreur DELETE /api/products :', error);
    res.status(500).json({ message: 'Erreur serveur lors du vidage de la liste.' });
  }
});

// ======================
// Front
// ======================
app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ======================
// Gestion des erreurs Multer / globales
// ======================
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ message: `Erreur upload : ${error.message}` });
  }

  if (error) {
    return res.status(400).json({ message: error.message || 'Une erreur est survenue.' });
  }

  next();
});

// ======================
// Démarrage du serveur
// ======================
async function startServer() {
  try {
    const connection = await pool.getConnection();
    console.log('Connecté à MySQL.');
    connection.release();

    app.listen(PORT, () => {
      console.log(`Serveur lancé sur http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('Impossible de se connecter à MySQL :', error.message);
    process.exit(1);
  }
}

startServer();