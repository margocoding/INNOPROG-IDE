// These helpers are compiled with the visible program in the ordinary console.
// Commands are line-oriented (marker, operation, breakpoints). No evaluation.
export function cppRuntime(id: string, marker: string, points: number[]) {
  return String.raw`#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include <algorithm>
#include <type_traits>
#include <unistd.h>
namespace ${id} {
using std::string;
const string tag="${marker}";
std::vector<int> points={${points.join(",")}};
std::vector<string> stack;
int depth=points.empty()?1:-1;
string quote(const string& s){
  string r="\"";
  for(unsigned char c:s.substr(0,240)){
    if(c=='"'||c=='\\') r+='\\';
    r+=c<32?' ':c;
  }
  return r+'"';
}
string readLine(){
  string s; char c;
  while(true){
    if(::read(0,&c,1)!=1) std::exit(0);
    if(c=='\n') return s;
    s+=c;
  }
}
struct Input:std::streambuf{
  string line;
  int_type underflow() override {
    std::cout<<tag<<"{\"prompt\":\"Введите данные\"}"<<std::endl;
    line=readLine().substr(tag.size()+1)+"\n";
    setg(&line[0],&line[0],&line[0]+line.size());
    return traits_type::to_int_type(line[0]);
  }
};
void attach(){ static Input input; if(std::cin.rdbuf()!=&input)std::cin.rdbuf(&input); }
struct Scope{
  Scope(const char* name){
    if(stack.empty())attach();
    stack.push_back(name);
  }
  ~Scope(){ stack.pop_back(); }
};
template<class T> string item(string name,const T& x){
  string v="…";
  if constexpr(std::is_arithmetic_v<T> || std::is_same_v<T,string>){
    std::ostringstream s; s<<std::boolalpha<<x; v=s.str();
  }
  return "["+quote(name)+","+quote(v)+"]";
}
template<class T> string list(string name,const T& x,size_t n){
  string r="["+quote(name)+","+quote("["+std::to_string(n)+"]")+",[";
  for(size_t i=0;i<n&&i<12;i++)
    r+=(i?",":"")+item("["+std::to_string(i)+"]",x[i]);
  return r+"]]";
}
template<class T,class A> string item(string name,const std::vector<T,A>& x){return list(name,x,x.size());}
template<class T,size_t N> string item(string name,const T (&x)[N]){return list(name,x,N);}
bool stop(int line){
  return int(stack.size())<=depth || std::find(points.begin(),points.end(),line)!=points.end();
}
void pause(int line,std::initializer_list<string> vars){
  string r=tag+"{\"line\":"+std::to_string(line)+",\"stack\":[";
  for(size_t i=0;i<stack.size()&&i<12;i++){
    if(r.back()!='[') r+=",";
    r+=quote(stack[stack.size()-1-i]);
  }
  r+="],\"variables\":[";
  bool first=true;
  for(const auto& v:vars){if(!first)r+=",";first=false;r+=v;}
  std::cout<<r<<"]}"<<std::endl;
  std::istringstream cmd(readLine());
  string prefix,op; cmd>>prefix>>op;
  if(prefix!=tag) std::exit(0);
  depth=op=="step"?2147483647:op=="next"?int(stack.size()):op=="out"?int(stack.size())-1:-1;
  points.clear(); int n; while(cmd>>n)points.push_back(n);
}
}
#line 1 "main.cpp"
`;
}

export function javaRuntime(id: string, marker: string, points: number[]) {
  return String.raw`
final class ${id} {
  static final String tag="${marker}";
  static final java.util.ArrayList<String> stack=new java.util.ArrayList<>();
  static final java.util.HashSet<Integer> points=new java.util.HashSet<>();
  static int depth=${points.length ? -1 : 1};
  static final java.io.BufferedReader reader=new java.io.BufferedReader(new java.io.InputStreamReader(System.in));
  static {
    for(int n:new int[]{${points.join(",")}})points.add(n);
    System.setIn(new java.io.InputStream(){
      byte[] line=new byte[0]; int i;
      public int read(){
        if(i==line.length){
          System.out.println(tag+"{\"prompt\":\"Введите данные\"}");
          line=(readLine().substring(tag.length()+1)+"\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);i=0;
        }
        return line[i++]&255;
      }
      public int read(byte[] b,int off,int len){
        if(len==0)return 0;
        b[off]=(byte)read();int n=Math.min(len-1,line.length-i);
        System.arraycopy(line,i,b,off+1,n);i+=n;return n+1;
      }
    });
  }
  static String readLine(){
    try{String s=reader.readLine();if(s!=null)return s;}catch(java.io.IOException ignored){}
    throw new IllegalStateException("Нет данных");
  }
  static String quote(String s){
    StringBuilder r=new StringBuilder("\"");
    for(int i=0;i<s.length()&&i<240;i++){
      char c=s.charAt(i);
      if(c=='"'||c=='\\')r.append('\\');
      r.append(c<32?' ':c);
    }
    return r.append('"').toString();
  }
  static String item(String name,Object x){ return value(name,x,0); }
  static String value(String name,Object x,int level){
    String r="["+quote(name)+",";
    if(level<2 && x!=null && x.getClass().isArray()){
      int n=java.lang.reflect.Array.getLength(x);
      r+=quote("["+n+"]")+",[";
      for(int i=0;i<n&&i<12;i++)r+=(i==0?"":",")+value("["+i+"]",java.lang.reflect.Array.get(x,i),level+1);
      return r+"]]";
    }
    String v=x==null||x instanceof String||x instanceof Number||x instanceof Boolean||x instanceof Character?String.valueOf(x):x.getClass().getSimpleName();
    return r+quote(v)+"]";
  }
  static boolean stop(int line){return stack.size()<=depth||points.contains(line);}
  static void pause(int line,String... vars){
    java.util.StringJoiner names=new java.util.StringJoiner(",");
    for(int i=stack.size()-1;i>=Math.max(0,stack.size()-12);i--) names.add(quote(stack.get(i)));
    System.out.println(tag+"{\"line\":"+line+",\"stack\":["+names+"],\"variables\":["+String.join(",",vars)+"]}");
    String[] cmd=readLine().split(" ");
    if(!cmd[0].equals(tag)) throw new IllegalStateException("Команда не распознана");
    depth=cmd[1].equals("step")?Integer.MAX_VALUE:cmd[1].equals("next")?stack.size():cmd[1].equals("out")?stack.size()-1:-1;
    points.clear();
    for(int i=2;i<cmd.length;i++)points.add(Integer.parseInt(cmd[i]));
  }
}
`;
}
