/*

Initialization

*/

const fs = require('fs');
const yaml = require('js-yaml');
const sqlite3 = require('sqlite3').verbose();
const nunjucks = require('nunjucks');
const offline = require('./offline');

exports.comm_voc = function(io){

      /*

      Dictionary for vocal commands..
      Load and send it from centralized config.yaml

      */

      fs.readFile('static/config.yaml', 'utf8', function (err,text) {
              if (err) { return console.log(err); }
              try {
                const config = yaml.load(text);
                const vocJson = JSON.stringify(config.vocabulaire);
                io.sockets.emit('dic_voc', vocJson);
              } catch (e) {
                console.error("Erreur lors du chargement du vocabulaire:", e);
              }
          }); // end fs.readFile
  }

exports.latex_voc = function(io){

        /*

        Dictionary of vocal commands for Latex syntax..

        */

        fs.readFile('static/latex_voc.json', 'utf8', function (err,text) {
                if (err) { return console.log(err); }
                 io.sockets.emit('dic_latex', text)
            }); // end fs.readFile
    }

exports.static_addr = function(app, express){

      /*

      Static addresses
      Load them and create the routes with express..

      */

      function case_array(elem,ob){
          if (Array.isArray(ob)){ return 'array' + elem }
          else{ return elem }
      }

      function flattenObject(ob) {
            var toReturn = {};

            for (var i in ob) {
                if (!ob.hasOwnProperty(i)) continue;

                if ((typeof ob[i]) == 'object' && ob[i] !== null) {
                    var flatObject = flattenObject(ob[i]);
                    for (var x in flatObject) {
                        if (!flatObject.hasOwnProperty(x)) continue;

                        toReturn[case_array(i,ob) + '§§' + case_array(x,flatObject)] = flatObject[x];

                    }
                } else {

                    toReturn[case_array(i,ob)] = ob[i];

                }
            }
            return toReturn;
        }

      function make_stat_addr(key,val){

            var newkey = key.replace(/array\d{1,3}/g,'').replace(/^(§§)/,'')
            newkey = newkey.replace(/(§§)$/,'').replace(/(§§)+/g,'/')
            if (newkey == ''){ stat_addr = val }
            else{ stat_addr = newkey + '/' +  val  }

            return stat_addr

      }

      try {
        const text = fs.readFileSync('static/config.yaml', 'utf8');
        const config = yaml.load(text); // yaml to js
        const flat_dic = flattenObject(config.addresses);
        console.log("mytests");

        for (const [key, val] of Object.entries(flat_dic)) {
          const stat_addr = make_stat_addr(key, val);
          console.log('final expr is ' + stat_addr);
          // redirect:false — several of these roots are big shared drives, and a
          // folder in one of them that happens to carry a page's name (e.g.
          // /mnt/sdata/utile) would otherwise win: serve-static answers the bare
          // /utile with a 301 to /utile/, and the page's asset URLs, being
          // relative, then resolve one level too deep. Without this, the request
          // falls through to the page route instead.
          // guarded: a root on a NAS that is away is skipped instead of hanging the request
          app.use(offline.guarded_static(express, stat_addr, { redirect: false })); // serve files from directory
        }
      } catch (e) {
        console.error("Erreur lors du chargement des adresses statiques:", e);
      }

      // Last, so the NAS keeps the upper hand while it is there.
      app.use(express.static(offline.OFFLINE_DIR, { redirect: false }));
      console.log('offline copies served from ' + offline.OFFLINE_DIR);

  } // end exports.static_addr

function make_html_around_md(file){

      /*

      Make the html around the markdown..

      */

      var list_plugins =  '\n'
      var files = fs.readdirSync('views/plugins')
      for (var f of files) {
          list_plugins += "    {% include 'plugins/" + f + "' %} \n"
      }
      console.log("### list_plugins_text " + list_plugins)
      page = '\n  {% include "md/inserted_file" %}  \n'.replace('inserted_file', file)

      var base = function(){/*

  {% extends "page_struct/base.html" %}

  {% block text %}
      insert_page
  {% endblock %}

  {% block plugins %}
       insert_plugins
  {% endblock %}

  */}.toString().slice(14,-3).replace('insert_page', page)
                             .replace('insert_plugins', list_plugins)

    console.log(base)
    return base

    }

function fill_globals(elem){

      /*

      Create the global variables used for pages communication..

      */
      console.log("create global variables.. ")
      global.dic_md['#' + elem] = elem + '_md'
      global.dic_md_name['#' + elem] = [elem + '_md', '_' + elem]
      global.dic_text_id[elem] = 'text-#' + elem
      global.list_md.push(elem + '_md')
      global.list_pages.push(elem)
      global.dic_text_id[''] = 'text-#main'

}

exports.feed_page = function(app, page){
  var model = make_html_around_md(page.name + '_md.html');
  // Browsers send non-ASCII paths percent-encoded (/r%C3%A9flexions) and
  // Express matches the raw path, so a route '/réflexions' alone never fires.
  // Register the encoded forms too (NFC is what browsers send).
  var paths = [page.path, encodeURI(page.path), encodeURI(page.path.normalize('NFC'))]
                .filter(function (p, i, a) { return a.indexOf(p) === i; });
  app.get(paths, function (req, res) {
    // A 301 to /page/ cached from before the redirect:false fix above can still
    // land a browser here one level too deep. Bounce it back to /page, or every
    // relative asset URL in the rendered page 404s and nothing gets built.
    if (page.path !== '/' && paths.some(function (p) { return req.path === p + '/'; })) {
      return res.redirect(302, page.path);
    }
    // Load aliases from config.yaml and pass to template
    var aliases = {};
    try {
      var configText = fs.readFileSync('static/config.yaml', 'utf8');
      var config = yaml.load(configText);
      aliases = config.aliases || {};
    } catch(e) { console.error('Error loading aliases:', e); }
    var html = nunjucks.renderString(model, { aliases: JSON.stringify(aliases) });
    res.send(html);
  });
}

exports.handle_pages = function(app, callback){

    /*

    Handle the pages defined by there md format. 

    */

    fs.readdir('views/md', (err, files) => {

        /*

        Create the template html for each md file in views..

        */

        var lmd = []
        var dic_app = {}
        files.forEach(file => {
            if (file.search('_md.html') != -1){
                console.log('#### found md !!! it is ' + file)
                model = make_html_around_md(file)                // template
                console.log('#### model is ' + model)
                var name = file.replace('_md.html','')
                lmd.push(name)
                dic_app[name] = {'path': '/' + name, 'name': name }
            }
        }) // end for
        console.log("list of the md is " + lmd)
        var data0 = JSON.stringify(lmd)
        var namefile0 = 'static/pages.json'
        fs.writeFile(namefile0 , data0, function(err) {
                if(err) { return console.log(err); }
                console.log("The file was saved as {} !".format(namefile0));

                pages(callback)

                Object.keys(dic_app).forEach(function(key) {
                    var page = dic_app[key];
                    exports.feed_page(app, page);
                });

          });    // end writeFile

    }) // end readdir

}

function pages(callback){

      /*


      */
      console.log("in pages")
      fs.readFile('static/pages.json', 'utf8', function (err,text) {

         /*

          Create the variable for exchanging text between html and md..

         */

          if (err) { return console.log(err); }
          let list_pages = JSON.parse(text);
          console.log("list_pages in function pages is " + list_pages)
          dic_glob = {}
          global.dic_md = {}
          global.dic_md_name = {}
          global.dic_text_id = {}
          global.list_md = []  // list markdowns
          global.list_pages = []  // list pages
          for (var page of list_pages){
             dic_glob['_' + page] = page
             fill_globals(page)
          }
          // NOTE: global.js generation is now disabled - data is sent via socket.io instead
          // See exports.pages_data() function and pages.html for the new implementation
          console.log("global.js file generation SKIPPED (using socket.io instead)")
          dic_glob['_main'] = '/'

          if(callback){ callback() }
        }); // end fs.readFile

  }


exports.color_tags = function(io){

  fs.readFile('static/config.yaml', 'utf8', function (err,text) {
          if (err) { return console.log(err); }
          try {
            const config = yaml.load(text);
            const colorTagsJson = JSON.stringify(config.color_tags);
            console.log('pingpong...')
            console.log(colorTagsJson)
            io.sockets.emit('dic_color_tags', colorTagsJson)
          } catch (e) {
            console.error("Erreur lors du chargement des color_tags:", e);
          }
      }); // end fs.readFile
}

exports.aliases = function(io){
  fs.readFile('static/config.yaml', 'utf8', function (err,text) {
          if (err) { return console.log(err); }
          try {
            const config = yaml.load(text);
            const aliasesJson = JSON.stringify(config.aliases || {});
            io.sockets.emit('dic_aliases', aliasesJson)
          } catch (e) {
            console.error("Erreur lors du chargement des aliases:", e);
          }
      });
}

exports.drawing_state = function(io){

  fs.readFile('static/drawing_state.json', 'utf8', function (err,text) {
          if (err) { return console.log(err); }
          console.log('drawing_state...')
          console.log(text)
          io.sockets.emit('dic_drawing_state', text)

      }); // end fs.readFile
}

exports.config_state = function(io){

  fs.readFile('static/config.yaml', 'utf8', function (err,text) {
          if (err) { return console.log(err); }
          try {
            const config = yaml.load(text);
            const configJson = JSON.stringify(config.config_style);
            console.log('config_state...')
            console.log(configJson)
            io.sockets.emit('config_state', configJson)
          } catch (e) {
            console.error("Erreur lors du chargement de config:", e);
          }
      }); // end fs.readFile
}

exports.pages_data = function(io, socket){

  /*

  Send pages data via socket.io instead of generating global.js

  To the socket that asked when given (a page loading), else to all the
  pages (pages created or changed). Each page receiving it rebinds its
  double-clicks: sent to all at each page load, it made every open tab
  redo that work whenever any tab loaded a page.

  */

  fs.readFile('static/pages.json', 'utf8', function (err,text) {
          if (err) { return console.log(err); }
          try {
            let list_pages = JSON.parse(text);
            console.log('pages_data...')

            // Build the same data structure as global.js
            let dic_glob = {};
            let dic_text_id = {};
            let list_md = [];

            for (var page of list_pages){
               dic_glob['_' + page] = page;
               dic_text_id[page] = 'text-#' + page;
               list_md.push(page + '_md');
            }
            dic_glob['_main'] = '/';
            dic_text_id[''] = 'text-#main';

            const pagesData = {
              dchandir: dic_glob,
              list_pages: list_pages,
              list_md: list_md,
              dic_text_id: dic_text_id
            };

            console.log('Emitting pages_data (' + list_pages.length + ' pages) to', socket ? 'one page' : 'all the pages');
            (socket || io.sockets).emit('pages_data', JSON.stringify(pagesData));
          } catch (e) {
            console.error("Erreur lors du chargement des pages_data:", e);
          }
      }); // end fs.readFile
}

exports.data_base = function(){

  const dbPath = path.resolve(__dirname, 'strap_database.db');

  // open the connexion to database
  let db = new sqlite3.Database(dbPath, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
    if (err) {
      console.error('connexion error:', err.message);
    } else {
      console.log('Connected to Sqlite databse.');
    }
  });

  function setupDatabase() {
    db.serialize(() => {
          // Ceate a table if it does not exist..
          db.run(`
            CREATE TABLE IF NOT EXISTS utilisateurs (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              nom TEXT NOT NULL,
              email TEXT UNIQUE,
              date_creation DATETIME DEFAULT CURRENT_TIMESTAMP
            )
          `, (err) => {
            if (err) {
              console.error('Error when creating the table:', err.message);
            } else {
              console.log('Users table checked and created.');
            }
          });
        });
      }

  // setup the databse
  setupDatabase();

  return db


}
