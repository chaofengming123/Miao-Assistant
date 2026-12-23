#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <winhttp.h>
#include <string>
#include <vector>
#include <memory>
#include <ctime>
#include <algorithm>
#include <cstdio>
using std::string;
using std::wstring;
#include "qq-menu.h"
extern "C" {
int sqlite3_open(const char*,void**);
int sqlite3_prepare_v2(void*,const char*,int,void**,const char**);
int sqlite3_bind_text(void*,int,const char*,int,void*);
int sqlite3_step(void*);
const unsigned char* sqlite3_column_text(void*,int);
int sqlite3_finalize(void*);
}
void* database;
wstring root;
void check(bool ok){ if(!ok) throw GetLastError(); }
string field(const string& json,const char* path){
    void* stmt=nullptr;
    check(sqlite3_prepare_v2(database,"SELECT json_extract(?1,?2)",-1,&stmt,nullptr)==0);
    sqlite3_bind_text(stmt,1,json.c_str(),-1,nullptr);
    sqlite3_bind_text(stmt,2,path,-1,nullptr);
    string result;
    if(sqlite3_step(stmt)==100){
        auto text=sqlite3_column_text(stmt,0);
        if(text) result=(const char*)text;
    }
    sqlite3_finalize(stmt);
    return result;
}
string readFile(const wstring& file){
    std::unique_ptr<FILE,decltype(&fclose)> f(_wfopen(file.c_str(),L"rb"),fclose);
    if(!f)return {};
    string data(1024*1024,0);
    data.resize(fread(data.data(),1,data.size(),f.get()));
    if(data.compare(0,3,"\xef\xbb\xbf")==0)data.erase(0,3);
    return data;
}
void writeFile(const wstring& name,const string& data){
    auto dest=root+name;
    auto temp=dest+L".tmp";
    FILE* f=_wfopen(temp.c_str(),L"wb");
    check(f!=nullptr);
    auto n=fwrite(data.data(),1,data.size(),f);
    int result=fclose(f);
    check(result==0 && n==data.size() && MoveFileExW(temp.c_str(),dest.c_str(),MOVEFILE_REPLACE_EXISTING));
}
using Handle=std::unique_ptr<void,decltype(&WinHttpCloseHandle)>;
Handle handle(HINTERNET h){check(h!=nullptr);return Handle(h,WinHttpCloseHandle);}
Handle request(HINTERNET server,const wchar_t* path,string body={},const wstring& header={}){
    auto req=handle(WinHttpOpenRequest(server,body.empty()?L"GET":L"POST",path,nullptr,nullptr,nullptr,WINHTTP_FLAG_SECURE));
    DWORD policy=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    check(WinHttpSetOption(req.get(),WINHTTP_OPTION_REDIRECT_POLICY,&policy,sizeof(policy)));
    if(!header.empty())check(WinHttpAddRequestHeaders(req.get(),header.c_str(),-1,WINHTTP_ADDREQ_FLAG_ADD));
    if(body.empty())check(WinHttpSetOption(req.get(),WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,nullptr,0));
    check(WinHttpSendRequest(req.get(),L"Content-Type: application/json",-1,body.data(),body.size(),body.size(),0));
    check(WinHttpReceiveResponse(req.get(),nullptr));
    DWORD status=0,size=sizeof(status);
    check(WinHttpQueryHeaders(req.get(),WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,nullptr,&status,&size,nullptr));
    check(status==(body.empty()?101u:200u));
    return req;
}
bool safe(const string& value){
    return !value.empty() && value.find_first_not_of("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_.+/=")==string::npos;
}
string token(HINTERNET session,const string& config){
    auto id=field(config,"$.qqAppId"),secret=field(config,"$.qqClientSecret");
    check(safe(id)&&safe(secret));
    auto host=handle(WinHttpConnect(session,L"bots.qq.com",443,0));
    auto req=request(host.get(),L"/app/getAppAccessToken","{\"appId\":\""+id+"\",\"clientSecret\":\""+secret+"\"}");
    string data;
    char buf[4096]; DWORD n;
    do {
        check(WinHttpReadData(req.get(),buf,sizeof(buf),&n));
        data.append(buf,n);
        check(data.size()<65536);
    } while(n);
    auto result=field(data,"$.access_token");
    check(safe(result));
    return result;
}
void sendText(HINTERNET ws,string data){
    check(!WinHttpWebSocketSend(ws,WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,data.data(),data.size()));
}
struct Ping {
    HINTERNET ws;
    HANDLE stop;
    DWORD interval;
    volatile LONG seq=-1,waiting=0;
};
DWORD WINAPI heartbeat(void* arg){
    auto& p=*(Ping*)arg;
    while(WaitForSingleObject(p.stop,p.interval)==WAIT_TIMEOUT){
        try {
            check(!InterlockedExchange(&p.waiting,1));
            LONG seq=p.seq;
            sendText(p.ws,"{\"op\":1,\"d\":"+(seq<0?string("null"):std::to_string(seq))+"}");
        } catch(...) {
            WinHttpWebSocketShutdown(p.ws,1000,nullptr,0);
            break;
        }
    }
    return 0;
}
string receive(HINTERNET ws){
    string msg;
    WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
    do {
        char buf[8192]; DWORD n;
        check(!WinHttpWebSocketReceive(ws,buf,sizeof(buf),&n,&type));
        check(type==WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE||type==WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE);
        msg.append(buf,n);
        check(msg.size()<524288);
    } while(type==WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE);
    return msg;
}
struct Menu {
    int mask=0;
    time_t until=0;
    string nonce;
    string select(string text,time_t now){
        if(std::find(std::begin(menuNames),std::end(menuNames),text)!=std::end(menuNames)){
            until=now+menuSeconds;
            mask=0;
        }else{
            if(now>=until)return {};
            if(text.rfind("喵办",0)==0){
                string prefix="喵办"+nonce+" ";
                if(text.rfind(prefix,0)!=0)return {};
                text.erase(0,prefix.size());
            }
            if(text=="取消"){until=0;return "cancel";}
            if(text=="确认"&&mask){until=0;return "pick-"+std::to_string(mask);}
            if(text=="全选")mask=15;
            else if(text=="清空")mask=0;
            else if(!text.empty()&&text.size()<=4&&text.find_first_not_of("1234")==string::npos){
                int bits=0;
                for(char c:text)bits|=1<<(c-'1');
                mask^=bits;
            }else if(text!="确认")return {};
        }
        static unsigned long long counter=GetTickCount64();
        nonce=std::to_string(++counter);
        return "menu";
    }
};
string menuPayload(const Menu& menu,const string& id,bool rich,bool cancel){
    string body=cancel?R"({"msg_type":0,"msg_seq":1,"msg_id":"@MSG@","content":"已取消本次选择"})":menuBodies[menu.mask][rich];
    for(size_t pos;(pos=body.find("@NONCE@"))!=string::npos;)body.replace(pos,7,menu.nonce);
    body.replace(body.find("@MSG@"),5,id);
    return body;
}
void reply(HINTERNET session,HINTERNET host,const string& owner,const string& id,const string& config,const Menu& menu,bool cancel){
    check(!owner.empty()&&owner.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")==string::npos);
    check(!id.empty()&&id.size()<1024&&id.find_first_of("\"\\\r\n\t")==string::npos);
    auto auth=token(session,config);
    wstring header=L"Authorization: QQBot "+wstring(auth.begin(),auth.end());
    wstring path=L"/v2/users/"+wstring(owner.begin(),owner.end())+L"/messages";
    for(int rich=cancel?0:1;rich>=0;--rich){
        try{
            auto req=request(host,path.c_str(),menuPayload(menu,id,rich,cancel),header);
            string data;
            char buf[4096];DWORD n;
            do{
                check(WinHttpReadData(req.get(),buf,sizeof(buf),&n));
                data.append(buf,n);
                check(data.size()<65536);
            }while(n);
            if(!field(data,"$.id").empty())return;
        }catch(...){if(!rich)throw;}
    }
    throw 1;
}
string parseCommand(const string& msg,const string& owner,Menu* menu=nullptr){
    if(owner.empty()||field(msg,"$.op")!="0"||field(msg,"$.t")!="C2C_MESSAGE_CREATE"||
       field(msg,"$.d.author.user_openid")!=owner)return {};
    auto stamp=field(msg,"$.d.timestamp");
    if(stamp.empty())return {};
    void* stmt=nullptr;
    check(!sqlite3_prepare_v2(database,"SELECT unixepoch('now')-unixepoch(?1) BETWEEN -30 AND 120",-1,&stmt,nullptr));
    sqlite3_bind_text(stmt,1,stamp.c_str(),-1,nullptr);
    bool fresh=sqlite3_step(stmt)==100 && sqlite3_column_text(stmt,0) && *sqlite3_column_text(stmt,0)=='1';
    sqlite3_finalize(stmt);
    if(!fresh)return {};
    auto content=field(msg,"$.d.content");
    content.erase(0,content.find_first_not_of(" \r\n\t"));
    content.erase(content.find_last_not_of(" \r\n\t")+1);
    if(content=="执行所有每日任务")return "all";
    if(content=="执行原神每日任务")return "genshin";
    if(content=="执行星铁每日任务")return "starrail";
    if(content=="执行明日方舟每日任务")return "arknights";
    if(content=="执行终末地每日任务")return "endfield";
    return menu?menu->select(content,time(nullptr)):string{};
}
void wake(const string& target){
    writeFile(L"pending-"+wstring(target.begin(),target.end()),std::to_string(time(nullptr)));
    wchar_t system[MAX_PATH];
    GetSystemDirectoryW(system,MAX_PATH);
    wstring exe=wstring(system)+L"\\schtasks.exe";
    wchar_t args[]=L"schtasks.exe /Run /TN DailyAssistant-QQ-Wake";
    PROCESS_INFORMATION proc={}; STARTUPINFOW info={}; info.cb=sizeof(info);
    check(CreateProcessW(exe.c_str(),args,nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,system,&info,&proc));
    CloseHandle(proc.hThread);
    CloseHandle(proc.hProcess);
}
string settings(){
    check(GetFileAttributesW((root+L"disabled").c_str())==INVALID_FILE_ATTRIBUTES);
    auto file=readFile(root+L"config-path.txt");
    int len=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,file.data(),file.size(),nullptr,0);
    check(len>0);
    wstring name(len,0);
    MultiByteToWideChar(CP_UTF8,0,file.data(),file.size(),name.data(),len);
    auto config=field(readFile(name),"$.notificationConfig");
    check(field(config,"$.qqNotificationEnabled")=="1");
    return config;
}
std::vector<string> seen;
void connectBot(bool probe){
    auto config=settings(),owner=field(config,"$.qqOpenId");
    check(!owner.empty());
    auto session=handle(WinHttpOpen(L"DailyAssistant/1",WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,nullptr,nullptr,0));
    WinHttpSetTimeouts(session.get(),10000,10000,10000,90000);
    auto auth=token(session.get(),config);
    auto host=handle(WinHttpConnect(session.get(),L"api.sgroup.qq.com",443,0));
    auto req=request(host.get(),L"/websocket");
    auto ws=handle(WinHttpWebSocketCompleteUpgrade(req.get(),0));
    req.reset();
    auto hello=receive(ws.get());
    check(field(hello,"$.op")=="10");
    DWORD interval=atoi(field(hello,"$.d.heartbeat_interval").c_str());
    check(interval>=1000 && interval<=120000);
    sendText(ws.get(),"{\"op\":2,\"d\":{\"token\":\"QQBot "+auth+"\",\"intents\":33554432,\"shard\":[0,1],\"properties\":{}}}");
    Menu menu;
    Ping ping{ws.get(),CreateEventW(nullptr,TRUE,FALSE,nullptr),interval};
    check(ping.stop!=nullptr);
    auto thread=CreateThread(nullptr,0,heartbeat,&ping,0,nullptr);
    if(!thread){CloseHandle(ping.stop);throw 1;}
    try {
        for(;;){
            auto msg=receive(ws.get());
            auto op=field(msg,"$.op"),seq=field(msg,"$.s");
            if(!seq.empty())InterlockedExchange(&ping.seq,atoi(seq.c_str()));
            if(op=="7"||op=="9")break;
            if(op=="11"||field(msg,"$.t")=="READY"){
                InterlockedExchange(&ping.waiting,0);
                writeFile(L"status",op=="11"?"heartbeat":"ready");
                if(op=="11" && (probe||settings()!=config))break;
            }
            if(probe||op!="0")continue;
            auto id=field(msg,"$.d.id");
            if(id.empty()||std::find(seen.begin(),seen.end(),id)!=seen.end())continue;
            auto target=parseCommand(msg,owner,&menu);
            if(target.empty())continue;
            if(settings()!=config)break;
            seen.push_back(id);
            if(seen.size()>512)seen.erase(seen.begin());
            if(target=="menu"||target=="cancel"){
                try{reply(session.get(),host.get(),owner,id,config,menu,target=="cancel");}
                catch(...){menu.until=0;writeFile(L"status","reply-error");}
            }else{menu.until=0;wake(target);}
        }
    }catch(...){}
    SetEvent(ping.stop);
    WaitForSingleObject(thread,INFINITE);
    CloseHandle(thread);
    CloseHandle(ping.stop);
}
int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR args,int){
    DWORD current=0;
    if(!ProcessIdToSessionId(GetCurrentProcessId(),&current)||current!=WTSGetActiveConsoleSessionId())return 1;
    HANDLE mutex=CreateMutexW(nullptr,FALSE,L"Local\\DailyAssistantQQListener");
    if(!mutex||(GetLastError()==ERROR_ALREADY_EXISTS&&wcscmp(args,L"--self-test")!=0))return 2;
    wchar_t filename[32768];
    DWORD count=GetModuleFileNameW(nullptr,filename,32768);
    if(!count || count>=32768)return 3;
    root=wstring(filename,count);
    root.resize(root.find_last_of(L'\\')+1);
    if(sqlite3_open(":memory:",&database))return 3;
    if(wcscmp(args,L"--self-test")==0){
        const string names[]={"所有","原神","星铁","明日方舟","终末地"};
        const string targets[]={"all","genshin","starrail","arknights","endfield"};
        char stamp[40];
        time_t now=time(nullptr);
        strftime(stamp,sizeof(stamp),"%Y-%m-%dT%H:%M:%SZ",gmtime(&now));
        for(int i=0;i<5;i++){
            string msg=R"({"op":0,"t":"C2C_MESSAGE_CREATE","d":{"author":{"user_openid":"owner"},"content":"执行)"+names[i]+R"(每日任务","timestamp":")"+stamp+R"("}})";
            if(parseCommand(msg,"owner")!=targets[i] || !parseCommand(msg,"other").empty())return 5;
        }
        Menu menu;
        if(!menu.select("确认",now).empty()||menu.select("菜单",now)!="menu")return 6;
        string previous=menu.nonce;
        if(menu.select("喵办"+previous+" 13",now)!="menu"||menu.mask!=5)return 7;
        if(!menu.select("喵办"+previous+" 确认",now).empty())return 8;
        auto payload=menuPayload(menu,"message",true,false);
        if(field(payload,"$.msg_id")!="message"||field(payload,"$.keyboard.content.rows[2].buttons[3].action.data")!="喵办"+menu.nonce+" 确认")return 9;
        if(menu.select("确认",now)!="pick-5"||!menu.select("确认",now).empty())return 10;
        menu.select("菜单",now);
        menu.select("全选",now);
        if(menu.mask!=15||!menu.select("确认",now+menuSeconds).empty())return 11;
        menu.select("日常",now);
        if(menu.select("取消",now)!="cancel"||!menu.select("1",now).empty())return 12;
        return 0;
    }
    bool probe=wcscmp(args,L"--probe")==0;
    for(;;){
        try{
            writeFile(L"status","connecting");
            connectBot(probe);
            if(probe)return 0;
        }catch(...){if(probe)return 4;}
        try{writeFile(L"status","retry");}catch(...){}
        Sleep(15000);
    }
}
