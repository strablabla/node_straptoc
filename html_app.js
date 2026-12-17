const https = require('https')
const http = require('http')
const express = require('express')
const path = require("path");
const open = require('open');
const fs = require('fs');
const yaml = require('js-yaml');
const nunjucks  = require('nunjucks');      // templating tool..

//-----------------

var util = require('./lib/util');
var re = require('./static/js/read_emit');
var modify = require('./static/js/modify_html');
var folders = require('./static/js/folders');
var init = require('./lib/init');
var subtit = require('./static/js/make_subtit');
var new_obj = require('./static/js/new_obj');
var store = require('./static/js/store');
var agenda = require('./static/js/agenda');
var minitables = require('./static/js/minitables');
var export_import = require('./static/js/export_import');
var config = require('./lib/config');
var annotations = require('./lib/annotations');
var bookmarks = require('./lib/bookmarks');
var reading_status = require('./lib/reading_status');
var reminders = require('./lib/reminders');
var cbz = require('./lib/cbz');
var offline = require('./lib/offline');

//--------------  Global error handlers (prevent server crash)

// When the window the server was started from goes away, stdout/stderr point
// at nothing and every write fails with EBADF (or EPIPE). With no listener,
// that failure surfaced as an uncaught exception, whose handler below logged
// it, which failed again: an endless loop pinning a core, the server alive
// on its port but answering nobody. A dead console is now simply ignored.
function isDeadConsoleError(err) {
    return err && (err.code === 'EBADF' || err.code === 'EPIPE' ||
                   err.code === 'ERR_STREAM_DESTROYED');
}
[process.stdout, process.stderr].forEach(function(stream) {
    stream.on('error', function(err) {
        if (!isDeadConsoleError(err)) throw err;
    });
});

process.on('uncaughtException', function(err) {
    if (isDeadConsoleError(err)) return;   // logging it would fail the same way
    console.error('[UNCAUGHT EXCEPTION]', err.message);
    console.error(err.stack);
});

process.on('unhandledRejection', function(reason, promise) {
    console.error('[UNHANDLED REJECTION]', reason);
});

//--------------  Load configuration

// Load server configuration from config.yaml
const configPath = './static/config.yaml';
let serverConfig = {
  port: 3001,
  host: '0.0.0.0',
  // Seconds to wait, after the last browser tab goes away, before stopping.
  // Long enough that a reload or a hop between pages — both of which drop the
  // socket for a second or two — does not take the server down under the
  // reader's feet. Set to 0 in config.yaml to keep the old behaviour of
  // running until killed by hand.
  idle_shutdown_sec: 120,
  ssl: {
    key: 'key.pem',
    cert: 'server.crt'
  }
};

try {
  const configFile = fs.readFileSync(configPath, 'utf8');
  const fullConfig = yaml.load(configFile);
  if (fullConfig.server) {
    serverConfig = {
      port: fullConfig.server.port || 3001,
      host: fullConfig.server.host || '0.0.0.0',
      idle_shutdown_sec: fullConfig.server.idle_shutdown_sec === undefined
                         ? 120 : Number(fullConfig.server.idle_shutdown_sec),
      ssl: {
        key: (fullConfig.server.ssl && fullConfig.server.ssl.key) || 'key.pem',
        cert: (fullConfig.server.ssl && fullConfig.server.ssl.cert) || 'server.crt'
      }
    };
  }
  console.log('Server configuration loaded from config.yaml');
} catch (err) {
  console.warn('Warning: Could not load server config from config.yaml, using defaults');
  console.warn('Error:', err.message);
}

//--------------  Server

// key.pem and server.crt are kept out of git: say how to get them rather
// than dying on a bare ENOENT.
var options;
try {
  options = {
    key: fs.readFileSync(serverConfig.ssl.key),
    cert: fs.readFileSync(serverConfig.ssl.cert)
  };
} catch (err) {
  console.error('[server] Cannot read the SSL key/certificate: ' + err.message);
  console.error('[server] Create a self-signed pair with:  npm run cert');
  process.exit(1);
}

var app = express()
var server =  https.createServer(options, app)

nunjucks.configure('views', {
    autoescape: true,
    express: app,
    watch:false,
    noCache: true

});

//--------------  static addresses (MUST be before routes)

// Mount lib directory specifically at /lib path
app.use('/lib', express.static('lib'))

init.static_addr(app, express)

init.handle_pages(app, function() {
    // Callback: handle_pages finished, global.list_md is now populated
    console.log('[html_app] handle_pages completed, calling save_regularly_all');
    util.save_regularly_all();
})

// app.get('/', function(req, res){ res.render('main.html'); });
page_main = { 'path': '/', 'name': 'main' }
init.feed_page(app, page_main);
app.get('/text', function(req, res){ res.render('struct/text.html'); });

export_import.setupRoutes(app);
cbz.setupRoutes(app);          // /cbz/pages and /cbz/page, one comic page at a time

// Route proxy pour PDFs externes (contournement CORS)
app.get('/proxy-pdf', async (req, res) => {
    const pdfUrl = req.query.url;
    if (!pdfUrl) {
        return res.status(400).send('URL manquante');
    }

    // Validation basique de l'URL
    try {
        new URL(pdfUrl);
    } catch (e) {
        return res.status(400).send('URL invalide');
    }

    try {
        const response = await fetch(pdfUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; PDFProxy/1.0)'
            }
        });

        if (!response.ok) {
            return res.status(response.status).send('Erreur fetch PDF: ' + response.statusText);
        }

        // Vérifier que c'est bien un PDF
        const contentType = response.headers.get('content-type');
        if (contentType) {
            res.setHeader('Content-Type', contentType);
        } else {
            res.setHeader('Content-Type', 'application/pdf');
        }

        // Headers pour le téléchargement et CORS
        res.setHeader('Access-Control-Allow-Origin', '*');

        // Stream la réponse vers le client
        const reader = response.body.getReader();
        const pump = async () => {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                res.write(Buffer.from(value));
            }
            res.end();
        };
        await pump();

    } catch (err) {
        console.error('Erreur proxy PDF:', err.message);
        res.status(500).send('Erreur proxy: ' + err.message);
    }
});

db = init.data_base()

db.run(
  `INSERT INTO utilisateurs (nom, email) VALUES (?, ?)`,
  ['Alice', 'alice@example.com'], // Email existant
  function(err) {
    if (err) {
      if (err.message.includes('UNIQUE constraint failed')) {
        console.log('this email is yet registered.');
        //
      } else {
        console.error('Erreur unexpected SQL :', err.message);
      }
    } else {
      console.log(`user inserted with ID: ${this.lastID}`);
    }
  }
);

db.all(`SELECT * FROM utilisateurs`, (err, rows) => {
  console.log(rows)
});

//--------------  websocket

// Loading socket.io
var io = require('socket.io')(server);
global.patt = ''                 // pattern for scroll position, used in modify.textarea_html
global.html_pos = 0              // position in html view,  used in modify.textarea_html
global.curr_text = '#main'
var comment = false;

// ========== INTERCEPT CONSOLE FOR DEBUG TERMINAL ==========
// Store original console methods
var originalConsole = {
  log: console.log,
  warn: console.warn,
  error: console.error,
  info: console.info
};

// Intercept console methods and broadcast to clients
function safeStringify(arg) {
  if (typeof arg !== 'object' || arg === null) return String(arg);
  try { return JSON.stringify(arg); }
  catch(e) { return '[Object]'; }
}

// The last lines, sent to each page as it connects: started from a launcher,
// the server has no window, and the Terminal tab of the debug panel
// (Ctrl+Shift+D) is where its messages are read, the startup ones included.
var TERMINAL_HISTORY_MAX = 1000;
var terminalHistory = [];

function interceptConsole(original, prefix) {
  return function() {
    original.apply(console, arguments);
    try {
      var message = prefix + Array.prototype.slice.call(arguments).map(safeStringify).join(' ');
      terminalHistory.push(message);
      if (terminalHistory.length > TERMINAL_HISTORY_MAX) terminalHistory.shift();
      io.sockets.emit('terminal_output', message);
    } catch(e) { /* ignore broadcast errors */ }
  };
}

console.log = interceptConsole(originalConsole.log, '[LOG] ');
console.warn = interceptConsole(originalConsole.warn, '[WARN] ');
console.error = interceptConsole(originalConsole.error, '[ERROR] ');
console.info = interceptConsole(originalConsole.info, '[INFO] ');

//----------- format strings..

String.prototype.format = function () {
  var i = 0, args = arguments;
  return this.replace(/{}/g, function () {
    return typeof args[i] != 'undefined' ? args[i++] : '';
  });
};

subtit.make_sub() // make the subtitles..

var users = {}
num_user = 0

// NOTE: save_regularly_all() is now called in handle_pages callback (line 85)
// to ensure global.list_md is populated before setting up autosave timers

// Setup annotation handlers ONCE (not per connection)
annotations.setupAnnotationHandlers(io)                              //---- annotations
bookmarks.setupBookmarkHandlers(io)                                  //---- bookmarks
reading_status.setupReadingStatusHandlers(io)                        //---- reading status
offline.setupOfflineHandlers(io)                                     //---- offline copies of NAS books

// Set app instance for config module
config.setApp(app)

// ---------- Stop once the last tab is gone ----------
// Closing the browser used to leave the server running for ever — a ghost
// holding port 3007, which the next start then collides with. It now counts
// its clients and bows out when none are left.
//
// Two guards. The countdown is re-checked when it fires rather than trusted
// from the moment it was armed, so a reconnection in between simply cancels
// it. And nothing is armed until a first client has actually connected: a
// server whose browser failed to open must stay up, not exit immediately.
var idleShutdownTimer = null;
var everHadClient = false;

function clientCount() {
    return io.sockets.sockets ? io.sockets.sockets.size : 0;
}

function cancelIdleShutdown() {
    if (idleShutdownTimer) {
        clearTimeout(idleShutdownTimer);
        idleShutdownTimer = null;
    }
}

function armIdleShutdown() {
    var delay = Number(serverConfig.idle_shutdown_sec);
    if (!everHadClient || !delay || delay <= 0) return;
    cancelIdleShutdown();
    idleShutdownTimer = setTimeout(function() {
        idleShutdownTimer = null;
        if (clientCount() > 0) return;      // someone came back meanwhile
        console.log('No client left for ' + delay + 's — stopping the server.');
        process.exit(0);
    }, delay * 1000);
}

// socket system... 
io.sockets.on('connection', function (socket) {
      socket.emit('terminal_history', terminalHistory);

      everHadClient = true;
      cancelIdleShutdown();
      socket.on('new_user', function(name_user){
          users[socket.id] =  name_user        // parseInt((num_user-1)/2)
          num_user += 1
          console.log('users[socket.id] is ' + users[socket.id])
          io.sockets.emit('add_new_user', { name_new_user: name_user, id_user: socket.id } )
      })

      //------------

      console.log('A client is connected!');
      console.log('[html_app] Client connected with initial globals:', {
          global_patt: global.patt,
          global_html_pos: global.html_pos,
          global_curr_text: global.curr_text
      });
      // NOTE: emit_from_read is now called in 'join' handler below
      // This ensures global values are updated by earlier socket events first

      socket.on('join', function(data) {
          console.log('[html_app] Received join event');
          console.log('[html_app] Current globals at join time:', {
              global_patt: global.patt,
              global_html_pos: global.html_pos,
              global_curr_text: global.curr_text
          });

          // Now call emit_from_read with potentially updated globals
          // emit_from_read will handle all the socket emissions (scroll, scroll_html, pattern)
          re.emit_from_read(socket, global.patt, global.html_pos);
      });       // end socket.on join

      socket.on('curr_txt', function(currtxt) {
          console.log('[html_app] Received curr_txt:', currtxt);
          global.curr_text = currtxt;
          console.log('[html_app] Updated global.curr_text to:', global.curr_text);
          // Send confirmation back to client
          socket.emit('globals_updated');
          console.log('[html_app] Sent globals_updated confirmation to client');
      });       // end socket.on curr_txt

      socket.on('scroll', function(patt) {
          console.log('[html_app] Received scroll pattern:', patt);

          // Try to parse as JSON to check if it has context
          try {
              var pattern_data = JSON.parse(patt);
              if (pattern_data.pattern) {
                  // New format with context
                  global.patt = pattern_data.pattern;
                  global.patt_prev = pattern_data.pattern_prev;
                  global.patt_next = pattern_data.pattern_next;
                  console.log('[html_app] Updated global.patt with context:', {
                      patt: global.patt,
                      patt_prev: global.patt_prev,
                      patt_next: global.patt_next
                  });
              } else {
                  // Fallback if JSON doesn't have expected structure
                  global.patt = patt;
                  global.patt_prev = null;
                  global.patt_next = null;
                  console.log('[html_app] Updated global.patt (no context):', global.patt);
              }
          } catch (e) {
              // Old format - plain string
              global.patt = patt;
              global.patt_prev = null;
              global.patt_next = null;
              console.log('[html_app] Updated global.patt (legacy format):', global.patt);
          }
      });       // end socket.on scroll

      socket.on('scroll_html', function(pos) {
          console.log('[html_app] Received scroll_html position:', pos);
          global.html_pos = pos;
          console.log('[html_app] Updated global.html_pos to:', global.html_pos);
      });       // end socket.on scroll_html

      new_obj.create(socket, app, io)

      modify.textarea_html(socket, io, fs, util, curr_text)        //---- textarea to html and viceversa
      folders.deals_with_pdfs(socket)                              //---- pdfs in folders
      agenda.handle(socket)                                        //---- agenda
      minitables.handle(socket)                                    //---- inline tables
      export_import.handleSocket(socket)                           //---- export/import
      config.handle(io,socket)

      socket.on('tchat_message',function(mess){
          io.sockets.emit('broadcast_message', { mess : mess.curr_message, name_user : users[socket.id] })
      })

      socket.on('trig_voice',function(name_page){
          io.sockets.emit('trig_voice_recogn', name_page)
          init.comm_voc(io)                                            //---- comm voc
          init.latex_voc(io)                                           //---- lateX voc commands
          init.drawing_state(io)                                       //---- drawing color
      })
      socket.on('ask_color_tags',function(){
          init.color_tags(io)
      })
      socket.on('ask_aliases',function(){
          init.aliases(io)
      })
      socket.on('ask_pages_data',function(){
          init.pages_data(io, socket)
      })

      socket.on('reminders_config_changed_internal', function(data) {
          try { var conf = JSON.parse(data); }
          catch(e) { console.error('[html_app] Invalid JSON in reminders_config_changed_internal:', e.message); return; }
          reminders.restart(io, conf);
      });

      socket.on('disconnect', () => {
        console.log('Client disconnected');
        delete users[socket.id];
        armIdleShutdown();
      });


}); // io.sockets.on connection

// Use configuration from config.yaml
var port = serverConfig.port;
var host = serverConfig.host;
// 0.0.0.0 (or ::) means "listen on every interface", not a place to go:
// Linux browsers tolerate it, Windows ones refuse it. Browse to 127.0.0.1
// rather than localhost: Windows resolves localhost to ::1 first, which an
// IPv4 listener refuses, and it waits ~2 s before falling back, per request.
var browseHost = (host === '0.0.0.0' || host === '::') ? '127.0.0.1' : host
var addr = 'https://{}'.format(browseHost) + ':{}/'.format(port)
server.listen(port, host, function() {
    console.log('Server running at {}'.format(addr));
    console.log('Port: {} | Host: {}'.format(port, host));
    open(addr);
});
// The port already taken is most often Straptoc itself, left running. Started
// from a launcher there is no window to report it in: open the running one,
// and stop this second server rather than leave it alive and useless.
server.on('error', function(err) {
    console.error('[server] Server error:', err.message);
    if (err.code !== 'EADDRINUSE') return;
    https.get(addr, { rejectUnauthorized: false }, function(res) {
        res.resume();
        console.log('Straptoc seems to be running already on port {}: opening it.'.format(port));
        open(addr).then(function() { process.exit(0) }, function() { process.exit(0) });
    }).on('error', function() {
        console.error('Port {} is taken and does not answer: Straptoc cannot start.'.format(port));
        process.exit(1);
    });
});

// Start reminder system
reminders.start(io);
