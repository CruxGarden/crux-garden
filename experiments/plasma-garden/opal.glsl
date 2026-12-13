// The same membrane and pigment as the calyx, wrapped around each hoop.
// The fine ribs fade before they reach the pixel limit on a distant hoop.
float foldAngle=phase*2.+float(id)*1.37+.48*sin(cycle);
float opening=.5+.5*cos(foldAngle);
float path=-.43+1.63*outwards.y+1.26*outwards.x+.93*sin(foldAngle)+.59*u;
vec3 petal=opal(path);
vec3 reverseFilm=opal(path+.71+rim);
float ribs=.5+.5*cos(phase*143.+u*2.);
ribs=pow(ribs,5.)*smoothstep(65.,160.,unit);
float ridge=exp(-sq((u-.24*cos(foldAngle))*4.8));
float lip=exp(-sq((abs(u)-.82)*7.5));
float openingLight=mix(.62,1.08,opening);
vec3 membrane=bg*.60+petal*(.22+.28*opening+.25*ridge+.17*ribs);
membrane+=mix(reverseFilm,highlight.rgb,.28)*(.82*lip+.22*edge+.16*fiber);
membrane+=petal*pow(max(0.,-face),2.)*.33;
membrane+=highlight.rgb*(.14*strip+.16*current);
membrane*=mix(.61,1.1,depth)*openingLight;
ringColor=mix(membrane,mat,.16);
