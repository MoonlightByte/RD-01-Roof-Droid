// Build the tablet's yaw atlas from V2-release-01 STL parts. No CAD changes.
// g++ -O3 -fopenmp render.cpp -o render -l:libwebp.so.7
// Run in a folder with the named binary STLs. Output: rd01.webp, 12 columns.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <vector>
using namespace std;
extern "C" size_t WebPEncodeRGBA(const unsigned char*,int,int,int,float,unsigned char**);
#ifdef PORTRAIT
// Close-up sheet for Bridge, poses -30..30 degrees, 600px per pose.
constexpr int W=600,H=330,S=2,X=W*S,Y=H*S,cols=5,rows=5;
#else
constexpr int W=320,H=176,S=3,X=W*S,Y=H*S,cols=12,rows=12;
#endif
constexpr float scale=X/290.f,deg=M_PI/180;
struct V {
    float x,y,z;
    V operator+(V b) const{return {x+b.x,y+b.y,z+b.z};}
    V operator-(V b) const{return {x-b.x,y-b.y,z-b.z};}
    V operator*(float a) const{return {x*a,y*a,z*a};}
    float dot(V b) const{return x*b.x+y*b.y+z*b.z;}
    V cross(V b) const{return {y*b.z-z*b.y,z*b.x-x*b.z,x*b.y-y*b.x};}
    float len() const{return sqrt(dot(*this));}
    V unit() const{return *this*(1/max(len(),.00001f));}
    V rot(float c,float s) const{return {x*c-y*s,y*c+x*s,z};}
};
enum Part {Base,Seal,Dome,Bezel,Glass,Rim,Amber};
struct Face {V a,b,c;Part part;};
vector<Face> parts;
void load(const char *file,Part part,V offset){
    ifstream f(file,ios::binary);
    uint32_t count=0;
    f.seekg(80); f.read((char*)&count,4);
    for(unsigned i=0;i<count;i++){
        V v[3]; f.ignore(12); f.read((char*)v,36); f.ignore(2);
        for(auto &p:v){
            if(part==Bezel)p={p.x,p.z,-p.y};
            p=p+offset;
        }
        parts.push_back({v[0],v[1],v[2],part});
    }
    if(!f||!count)throw runtime_error(file);
}
void disc(V center,V n,float radius,Part part){
    V u=n.cross({0,0,1}).unit()*radius,v=n.cross(u);
    V last=center+u;
    for(int i=1;i<=96;i++){
        float a=i*2*M_PI/96;
        V p=center+u*cos(a)+v*sin(a);
        parts.push_back({center,last,p,part}); last=p;
    }
}
const V origin={0,0,22.1},eye={0,-81.7,74};
const float ct=cos(14*deg),st=sin(14*deg);
V project(V p){return {X*.5f+p.x*scale,(121-p.y*st-p.z*ct)*scale,p.z*st-p.y*ct};}
struct Hit {float depth=-999; V p,n; Part part;};
void draw(vector<Hit> &buf,const Face &f,float c,float s){
    V n=(f.b-f.a).cross(f.c-f.a).unit();
    V a=project(f.a.rot(c,s)), b=project(f.b.rot(c,s)),d=project(f.c.rot(c,s));
    V u=b-a,v=d-a;
    float det=u.x*v.y-v.x*u.y;
    if(det>=-0.000001)return;
    int x0=max(0,int(min({a.x,b.x,d.x}))),x1=min(X-1,int(max({a.x,b.x,d.x})));
    int y0=max(0,int(min({a.y,b.y,d.y}))),y1=min(Y-1,int(max({a.y,b.y,d.y})));
    for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){
        float i=((x+.5f-a.x)*v.y-(y+.5f-a.y)*v.x)/det;
        float j=((y+.5f-a.y)*u.x-(x+.5f-a.x)*u.y)/det;
        if(i<0||j<0||i+j>1)continue;
        auto &h=buf[y*X+x];
        float z=a.z+i*u.z+j*v.z;
        if(z>h.depth)h={z,f.a+(f.b-f.a)*i+(f.c-f.a)*j,n,f.part};
    }
}
const V silver{192,199,209},blue{34,61,110},black{22,27,36};
float sat(float v){return clamp(v,0.f,1.f);}
V shade(const vector<Hit>& buf,int x,int y,float c,float s){
    auto h=buf[y*X+x];
    V n=h.n,p=h.p,color=black;
    float r=hypot(p.x,p.y),z=p.z;
    if(h.part==Base){
        color=z<4?black:(z<12||(z>=24&&z<32))?blue:silver;
        V radial{p.x/r,p.y/r,0};
        if(n.dot(radial)<-.05f||r<88)color=black;
        if(abs(n.x*radial.y-n.y*radial.x)<.055f)
            n=radial*sqrt(max(0.f,1-n.z*n.z))+V{0,0,n.z};
    }
    if(h.part==Dome){
        V radial=(p-origin).unit();
        float re=hypot(p.x,z-eye.z);
        bool hood=p.y<-45&&re<25&&(re<24.5||(p-origin).len()>93);
        color=(hood||(z>68&&z<77)||(z>96&&z<110))?blue:silver;
        if(n.dot(radial)>.993)n=radial;
        if((p-origin).len()<92.55f&&!hood)color=black;
    }
    if(h.part==Glass){
        float u=p.x/19,v=(p.z-74)/19;
        float glint=exp(-48*((u+.37f)*(u+.37f)+(v-.44f)*(v-.44f)));
        #ifdef PORTRAIT
        const float rad=hypot(u,v);
        float ring=exp(-1600*pow(rad-.68f,2))+exp(-2600*pow(rad-.89f,2))*.58f;
        return V{3,7,13}+V{18,38,67}*(sat(v+.1f)+ring)+V{176,208,242}*glint;
#else
        return V{9,14,22}+V{28,48,74}*(sat(v+.05f)*sat(2-2*(u*u+v*v)))+V{105,150,185}*glint;
#endif
    }
    if(h.part==Amber)return {255,166,53};
    if(h.part>=Dome)n=n.rot(c,s);
    // Depth discontinuities darken recessed rings, speaker holes and panel edges.
    float occ=0;
    for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++)if(dx||dy)
        for(int k:{2,5,11}){
            int i=x+k*dx,j=y+k*dy;
            if(i<0||j<0||i>=X||j>=Y)continue;
            float dd=buf[j*X+i].depth-h.depth;
            if(dd>16)continue;
            V offset{dx*k/scale,-dy*k/scale*st-dd*ct,-dy*k/scale*ct+dd*st};
            occ+=sat(offset.unit().dot(n)-.05f);
        }
    V view{0,-ct,st},key=V{-.56f,-.62f,.75f}.unit();
    V reflect=n*(2*n.dot(view))-view;
    float spec=pow(sat(reflect.dot(key)),12)*58+pow(sat(reflect.dot(V{.83f,-.25f,.5f}.unit())),8)*52;
    float fill=.60f+.40f*sat(n.dot(key))+.13f*n.z+.12f*sat(n.x);
    if(h.part==Base)fill*=.78f+.22f*sat((r-90)/16);
    float rim=pow(1-sat(n.dot(view)),3);
#ifdef PORTRAIT
    // Cool edge lights and a narrow softbox on the lacquer.
    V edge=V{55,118,175}*(rim*.82f);
    float stripe=pow(sat(reflect.dot(V{.86f,-.5f,.04f}.unit())),34)*43;
    return (color*(fill*1.04f-.06f)+edge+V{1,1,1}*(stripe+spec))*(1-min(.8f,occ*.1f));
#else
    return (color*fill+V{1,1,1}*(spec+rim*30))*(1-min(.79f,occ*.094f));
#endif
}
int main(){
    load("M_BASE_HALF_Q1Q2_ASA_r11_SEAT.stl",Base,{0,63,0});
    load("M_BASE_HALF_Q3Q4_ASA_r11.stl",Base,{0,-63,0});
    load("M_WIPER_TPU_P2.stl",Seal,{0,0,45});
    vector<Hit> base(X*Y);
    for(auto &f:parts)draw(base,f,1,0);
    parts.clear();
    load("29_Dome_shell_r12.stl",Dome,{});
    load("28_Eye_bezel_and_hidden_arms_P3.stl",Bezel,{0,-83.5,74});
    disc({0,-80.4,74},{0,-1,0},20,Glass);
    for(float a:{224*deg,316*deg}){
        float z=(87.2f-origin.z)/92.9f,r=sqrt(1-z*z);
        V n{cos(a)*r,sin(a)*r,z};
        disc(origin+n*95.3f,n,3.5,Rim);
        disc(origin+n*95.4f,n,2.4,Amber);
    }
    vector<unsigned char> pixels(W*H*cols*rows*4);
    #pragma omp parallel for num_threads(6)
    for(int frame=0;frame<cols*rows;frame++){
        float a=(frame-(cols==5?12:0))*2.5f*deg,c=cos(a),s=sin(a);
        auto buf=base;
        for(auto &f:parts)draw(buf,f,c,s);
        for(int y=0;y<H;y++)for(int x=0;x<W;x++){
            V sum{}; int hits=0;
            for(int j=y*S;j<(y+1)*S;j++)for(int i=x*S;i<(x+1)*S;i++){
                if(buf[j*X+i].depth<-900)continue;
                sum=sum+shade(buf,i,j,c,s);hits++;
            }
            if(!hits)continue;
            int offset=((y+frame/cols*H)*W*cols+x+frame%cols*W)*4;
            for(auto channel:{sum.x,sum.y,sum.z})pixels[offset++]=clamp(channel/hits,0.f,255.f);
            pixels[offset]=255*hits/(S*S);
        }
    }
    unsigned char *webp=nullptr;
    auto bytes=WebPEncodeRGBA(pixels.data(),W*cols,H*rows,W*cols*4,92,&webp);
    if(!bytes||!ofstream(cols==5?"portrait.webp":"rd01.webp",ios::binary).write((char*)webp,bytes))return 1;
}
