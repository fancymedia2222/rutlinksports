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
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per windowMs
});
app.use('/api/', limiter);

const requireExtension = (req, res, next) => {
  // Skip extension check for specific routes
  const skipRoutes = [
    '/api/extension-check',
    '/404.html',
    '/extension-required.html',
    '/.well-known/',
    '/favicon.ico',
    '/manifest.json',
    '/robots.txt'
  ];
  
  // Check if the request should skip extension verification
  const shouldSkip = skipRoutes.some(route => req.path.startsWith(route));
  
  if (shouldSkip) {
    return next();
  }
  
  // Debug: Log all headers
  console.log('=== Extension Check Debug ===');
  console.log('Path:', req.path);
  console.log('Method:', req.method);
  console.log('Extension ID Header:', req.headers['x-extension-id']);
  console.log('Extension Version Header:', req.headers['x-extension-version']);
  
  // Check for extension headers
  const extensionId = req.headers['x-extension-id'];
  const extensionVersion = req.headers['x-extension-version'];
  
  // Your extension's expected ID
  const REQUIRED_EXTENSION_ID = 'sportforum-access-extension';
  const MIN_VERSION = '1.0';
  
  // Allow bypassing extension check in development mode
  if (process.env.NODE_ENV === 'development' && process.env.BYPASS_EXTENSION === 'true') {
    console.log('BYPASSING EXTENSION CHECK (Development Mode)');
    return next();
  }
  
  // For HTML pages (navigation requests), serve with extension check
  const isHtmlPage = !req.path.startsWith('/api/') && 
                     !req.path.includes('.') && 
                     req.method === 'GET' &&
                     req.headers.accept && 
                     req.headers.accept.includes('text/html');
  
  if (isHtmlPage) {
    // For HTML pages, inject extension check script
    console.log('HTML PAGE REQUEST - Will inject extension check');
    
    // Serve the page but with extension validation script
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
  
  // For API requests, strict extension check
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
  
  // Extension is present and valid, continue
  next();
};

// Helper function to get HTML file path
function getHtmlFilePath(reqPath) {
  const path = require('path');
  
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

// MongoDB Connection with timeout and retry logic
const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGODB_URI || 'mongodb+srv://benthuhai:tEGYydJI3ddZUOYK@cluster0.k7tymu2.mongodb.net/rutlinkteamonl?retryWrites=true&w=majority&appName=Cluster0', {
      serverSelectionTimeoutMS: 5000, // Timeout after 5s instead of 30s
      socketTimeoutMS: 45000, // Close sockets after 45s of inactivity
      maxPoolSize: 10, // Maintain up to 10 socket connections
      minPoolSize: 5, // Maintain a minimum of 5 socket connections
    });
    
    console.log(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error('MongoDB connection error:', error);
    // Retry connection after 5 seconds
    setTimeout(connectDB, 5000);
  }
};

// Handle connection errors
mongoose.connection.on('error', (err) => {
  console.error('MongoDB connection error:', err);
});

mongoose.connection.on('disconnected', () => {
  console.log('MongoDB disconnected. Attempting to reconnect...');
  connectDB();
});

connectDB();

// User Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  isAdmin: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

// URL Schema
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

// Generate random slug
const generateSlug = () => {
  return crypto.randomBytes(4).toString('hex');
};

// JWT Auth Middleware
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

// Admin middleware
const requireAdmin = (req, res, next) => {
  if (!req.user || !req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};

// IMPORTANT: Put redirect route BEFORE extension middleware
// This ensures redirects work without extension check
app.get('/:slug', async (req, res, next) => {
  try {
    const { slug } = req.params;
    
    // Skip if this looks like a known page route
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

// Apply extension middleware AFTER redirect route
// This applies to all routes except the redirect route above
app.use(requireExtension);

// Routes that require extension check
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/register', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

app.get('/vipxilip', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Extension check endpoint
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

// Auth Routes
app.post('/api/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    // Check if user exists
    const existingUser = await User.findOne({
      $or: [{ username }, { email }]
    }).maxTimeMS(5000);

    if (existingUser) {
      return res.status(400).json({ error: 'Username or email already exists' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create user (first user is admin)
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

app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    // Find user
    const user = await User.findOne({ username }).maxTimeMS(5000);
    if (!user) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    // Check password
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
app.post('/api/shorten', authenticateToken, async (req, res) => {
  try {
    const { originalUrl, customSlug } = req.body;

    if (!originalUrl) {
      return res.status(400).json({ error: 'URL is required' });
    }

    // Validate URL
    try {
      new URL(originalUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid URL format' });
    }

    let slug = customSlug;
    if (!slug) {
      // Generate unique slug
      do {
        slug = generateSlug();
      } while (await Url.findOne({ slug }).maxTimeMS(5000));
    } else {
      // Check if custom slug exists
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

app.get('/api/urls', authenticateToken, async (req, res) => {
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

app.delete('/api/urls/:id', authenticateToken, async (req, res) => {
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
app.get('/api/admin/stats', authenticateToken, requireAdmin, async (req, res) => {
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

app.get('/api/admin/users', authenticateToken, requireAdmin, async (req, res) => {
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

app.get('/api/admin/urls', authenticateToken, requireAdmin, async (req, res) => {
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

app.delete('/api/admin/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    // Delete user and their URLs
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

app.delete('/api/admin/urls/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await Url.findByIdAndDelete(req.params.id);
    res.json({ message: 'URL deleted successfully' });
  } catch (error) {
    console.error('Admin delete URL error:', error);
    res.status(500).json({ error: 'Server error while deleting URL' });
  }
});

// Error handling middleware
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