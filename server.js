const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

const app = express();

// Middleware
app.use(express.json());
app.use(express.static('public'));
app.set('view engine', 'ejs');

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100
});
app.use('/api/', limiter);

const requireExtension = (req, res, next) => {
  const skipRoutes = [
    '/api/extension-check',
    '/404.html',
    '/extension-required.html',
    '/.well-known/',
    '/favicon.ico',
    '/manifest.json',
    '/robots.txt'
  ];
  
  const shouldSkip = skipRoutes.some(route => req.path.startsWith(route));
  
  if (shouldSkip) {
    return next();
  }
  
  console.log('=== Extension Check Debug ===');
  console.log('Path:', req.path);
  console.log('Method:', req.method);
  console.log('Extension ID Header:', req.headers['x-extension-id']);
  console.log('Extension Version Header:', req.headers['x-extension-version']);
  
  const extensionId = req.headers['x-extension-id'];
  const extensionVersion = req.headers['x-extension-version'];
  
  const REQUIRED_EXTENSION_ID = 'sportforum-access-extension';
  const MIN_VERSION = '1.0';
  
  if (process.env.NODE_ENV === 'development' && process.env.BYPASS_EXTENSION === 'true') {
    console.log('BYPASSING EXTENSION CHECK (Development Mode)');
    return next();
  }
  
  const isHtmlPage = !req.path.startsWith('/api/') && 
                     !req.path.includes('.') && 
                     req.method === 'GET' &&
                     req.headers.accept && 
                     req.headers.accept.includes('text/html');
  
  if (isHtmlPage) {
    console.log('HTML PAGE REQUEST - Will inject extension check');
    
    const filePath = getHtmlFilePath(req.path);
    
    if (filePath) {
      return res.sendFile(filePath, (err) => {
        if (err) {
          console.error('Error serving file:', err);
          return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
        }
      });
    }
    
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  
  if (req.path.startsWith('/api/')) {
    if (!extensionId || extensionId !== REQUIRED_EXTENSION_ID) {
      console.log('EXTENSION CHECK FAILED FOR API REQUEST');
      return res.status(403).json({ 
        error: 'Extension required', 
        code: 'EXTENSION_REQUIRED',
        details: {
          required: REQUIRED_EXTENSION_ID,
          received: extensionId || null,
          message: 'Please install the SportForum extension to use this service'
        }
      });
    }
  }
  
  console.log('EXTENSION CHECK PASSED OR DEFERRED');
  console.log('=============================');
  
  next();
};

function getHtmlFilePath(reqPath) {
  switch (reqPath) {
    case '/':
      return path.join(__dirname, 'public', 'index.html');
    case '/login':
      return path.join(__dirname, 'public', 'login.html');
    case '/vipxilip':
      return path.join(__dirname, 'public', 'register.html');
    case '/dashboard':
      return path.join(__dirname, 'public', 'dashboard.html');
    case '/admin':
      return path.join(__dirname, 'public', 'admin.html');
    default:
      return null;
  }
}

// MongoDB Connection
const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
      maxPoolSize: 10,
      minPoolSize: 5,
    });
    
    console.log(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error('MongoDB connection error:', error);
    setTimeout(connectDB, 5000);
  }
};

mongoose.connection.on('error', (err) => {
  console.error('MongoDB connection error:', err);
});

mongoose.connection.on('disconnected', () => {
  console.log('MongoDB disconnected. Attempting to reconnect...');
  connectDB();
});

connectDB();

// Schemas
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  isAdmin: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

const urlSchema = new mongoose.Schema({
  originalUrl: { type: String, required: true },
  shortUrl: { type: String, required: true },
  slug: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  clicks: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  lastClickedAt: { type: Date }
});

const User = mongoose.model('User', userSchema);
const Url = mongoose.model('Url', urlSchema);

const generateSlug = () => {
  return crypto.randomBytes(4).toString('hex');
};

const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'fallback-secret');
    const user = await User.findById(decoded.userId).select('-password');
    if (!user) {
      return res.status(403).json({ error: 'User not found' });
    }
    req.user = user;
    next();
  } catch (error) {
    return res.status(403).json({ error: 'Invalid token' });
  }
};

const requireAdmin = (req, res, next) => {
  if (!req.user || !req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};

// ============================================
// CRITICAL FIX: API ROUTES MUST COME FIRST
// ============================================

// Extension check endpoint - NO MIDDLEWARE
app.get('/api/extension-check', (req, res) => {
  const extensionId = req.headers['x-extension-id'];
  const extensionVersion = req.headers['x-extension-version'];
  
  res.json({
    hasExtension: !!extensionId,
    extensionId: extensionId || null,
    version: extensionVersion || null,
    required: 'sportforum-access-extension'
  });
});

// Auth Routes - WITH EXTENSION MIDDLEWARE
app.post('/api/register', requireExtension, async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    const existingUser = await User.findOne({
      $or: [{ username }, { email }]
    }).maxTimeMS(5000);

    if (existingUser) {
      return res.status(400).json({ error: 'Username or email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const userCount = await User.countDocuments().maxTimeMS(5000);
    
    const user = new User({
      username,
      email,
      password: hashedPassword,
      isAdmin: userCount === 0
    });

    await user.save();

    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET || 'fallback-secret',
      { expiresIn: '7d' }
    );

    res.status(201).json({
      message: 'User created successfully',
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        isAdmin: user.isAdmin
      }
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Server error during registration' });
  }
});

app.post('/api/login', requireExtension, async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const user = await User.findOne({ username }).maxTimeMS(5000);
    if (!user) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET || 'fallback-secret',
      { expiresIn: '7d' }
    );

    res.json({
      message: 'Login successful',
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        isAdmin: user.isAdmin
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error during login' });
  }
});

// URL Routes
app.post('/api/shorten', requireExtension, authenticateToken, async (req, res) => {
  try {
    const { originalUrl, customSlug } = req.body;

    if (!originalUrl) {
      return res.status(400).json({ error: 'URL is required' });
    }

    try {
      new URL(originalUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid URL format' });
    }

    let slug = customSlug;
    if (!slug) {
      do {
        slug = generateSlug();
      } while (await Url.findOne({ slug }).maxTimeMS(5000));
    } else {
      const existingUrl = await Url.findOne({ slug }).maxTimeMS(5000);
      if (existingUrl) {
        return res.status(400).json({ error: 'Custom slug already exists' });
      }
    }

    const shortUrl = `${process.env.SHORT_URL_DOMAIN}/${slug}`;

    const url = new Url({
      originalUrl,
      shortUrl,
      slug,
      userId: req.user._id
    });

    await url.save();

    res.status(201).json({
      message: 'Tạo thành công link',
      data: {
        originalUrl: url.originalUrl,
        shortUrl: url.shortUrl,
        slug: url.slug,
        clicks: url.clicks,
        createdAt: url.createdAt
      }
    });
  } catch (error) {
    console.error('Shorten error:', error);
    res.status(500).json({ error: 'Server error while shortening URL' });
  }
});

app.get('/api/urls', requireExtension, authenticateToken, async (req, res) => {
  try {
    const urls = await Url.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .maxTimeMS(5000);

    res.json({ data: urls });
  } catch (error) {
    console.error('Get URLs error:', error);
    res.status(500).json({ error: 'Server error while fetching URLs' });
  }
});

app.delete('/api/urls/:id', requireExtension, authenticateToken, async (req, res) => {
  try {
    const url = await Url.findOne({
      _id: req.params.id,
      userId: req.user._id
    }).maxTimeMS(5000);

    if (!url) {
      return res.status(404).json({ error: 'URL not found' });
    }

    await Url.findByIdAndDelete(req.params.id);
    res.json({ message: 'URL deleted successfully' });
  } catch (error) {
    console.error('Delete URL error:', error);
    res.status(500).json({ error: 'Server error while deleting URL' });
  }
});

// Admin Routes
app.get('/api/admin/stats', requireExtension, authenticateToken, requireAdmin, async (req, res) => {
  try {
    const [userCount, urlCount, totalClicks] = await Promise.all([
      User.countDocuments().maxTimeMS(5000),
      Url.countDocuments().maxTimeMS(5000),
      Url.aggregate(
        [{ $group: { _id: null, total: { $sum: '$clicks' } } }],
        { maxTimeMS: 5000 }
      )
    ]);

    res.json({
      users: userCount,
      urls: urlCount,
      totalClicks: totalClicks[0]?.total || 0
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({ error: 'Server error while fetching stats' });
  }
});

app.get('/api/admin/users', requireExtension, authenticateToken, requireAdmin, async (req, res) => {
  try {
    const users = await User.find({})
      .select('-password')
      .sort({ createdAt: -1 })
      .maxTimeMS(5000);

    res.json({ data: users });
  } catch (error) {
    console.error('Admin users error:', error);
    res.status(500).json({ error: 'Server error while fetching users' });
  }
});

app.get('/api/admin/urls', requireExtension, authenticateToken, requireAdmin, async (req, res) => {
  try {
    const urls = await Url.find({})
      .populate('userId', 'username')
      .sort({ createdAt: -1 })
      .maxTimeMS(5000);

    res.json({ data: urls });
  } catch (error) {
    console.error('Admin URLs error:', error);
    res.status(500).json({ error: 'Server error while fetching URLs' });
  }
});

app.delete('/api/admin/users/:id', requireExtension, authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    await Promise.all([
      User.findByIdAndDelete(req.params.id),
      Url.deleteMany({ userId: req.params.id })
    ]);

    res.json({ message: 'User and their URLs deleted successfully' });
  } catch (error) {
    console.error('Admin delete user error:', error);
    res.status(500).json({ error: 'Server error while deleting user' });
  }
});

app.delete('/api/admin/urls/:id', requireExtension, authenticateToken, requireAdmin, async (req, res) => {
  try {
    await Url.findByIdAndDelete(req.params.id);
    res.json({ message: 'URL deleted successfully' });
  } catch (error) {
    console.error('Admin delete URL error:', error);
    res.status(500).json({ error: 'Server error while deleting URL' });
  }
});

// ============================================
// HTML PAGE ROUTES (with extension check)
// ============================================

app.get('/', requireExtension, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/login', requireExtension, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/register', requireExtension, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

app.get('/vipxilip', requireExtension, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

app.get('/dashboard', requireExtension, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/admin', requireExtension, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// ============================================
// REDIRECT ROUTE - MUST BE LAST
// ============================================

app.get('/:slug', async (req, res, next) => {
  try {
    const { slug } = req.params;
    
    // Skip known page routes (already handled above)
    const knownRoutes = ['login', 'register', 'vipxilip', 'dashboard', 'admin'];
    if (knownRoutes.includes(slug)) {
      return next();
    }
    
    const url = await Url.findOne({ slug }).maxTimeMS(5000);
    if (!url) {
      return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
    }

    // Update click count
    await Url.findByIdAndUpdate(url._id, {
      $inc: { clicks: 1 },
      lastClickedAt: new Date()
    });

    res.redirect(url.originalUrl);
  } catch (error) {
    console.error('Redirect error:', error);
    res.status(500).send('Server error');
  }
});

// Error handling
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use((req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log('Extension detection is', process.env.BYPASS_EXTENSION === 'true' ? 'DISABLED (dev mode)' : 'ENABLED');
});