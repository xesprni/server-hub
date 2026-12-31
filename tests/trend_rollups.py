"""Requires a disposable lab PostgreSQL container. No network outside loopback."""
from isolated import local_pg
from lab import agent, req, prefix
import subprocess
import json
import time

docker,_=local_pg()
host=prefix+"trend"
agent(host,prefix,["monitor"])
end=int(time.time())//3600*3600-86400
start=end-12*3600
rows=[]
def seed(src,hour,value,peak,loss=None,attempts=0,generation=0,legacy=False):
    detail={"window":3600,"rollup":1,"intervals":[[hour,hour+3600]]}
    if loss is not None:
        detail.update(loss=loss,maxLoss=loss,attempts=attempts)
        if loss==1:
            detail.update(outageWindows=12,outages=[[hour,hour+3600]])
    if legacy:
        detail={"loss":0,"window":3600,"attempts":3}
    if src=="host":
        detail["gauges"]={"memory":[value,1,value,peak]}
    data=dict(generation=generation,n=1,valid=int(value is not None),total=value or 0,peak=peak,avg=value,
              windows=12,failed=int(value is None),bytes=1,coverage=1,detail=detail)
    rows.append(f"('{host}','{src}',{hour},'{json.dumps(data)}')")
for i in range(12):
    hour=start+3600*i
    seed("host",hour,25,96 if i==0 else 25)
    seed("probe",hour,10 if i==11 else None,10 if i==11 else None,0 if i==11 else 1,1 if i==11 else 3)
seed("sparse",end-3600,7,12,0,3)
seed("sparse",start,50,50,1,1,99)
seed("legacy",start,10,21,legacy=True)
seed("boundary",start-3600,12,43,0,3)
seed("boundary",start,7,30,0,4)
seed("boundary",end,100,100,1,4)
sql="insert into metric_1h(host,source,hour,data) values "+",".join(rows)
subprocess.run(docker+["psql","-X","-U","postgres","-d","hub","-v","ON_ERROR_STOP=1","-c",sql],capture_output=True,check=True)
for days,step in [(365,43200),(90,10800),(31,3600)]:
    data=req(f"/metrics/trends?host={host}&from={end-days*86400}&until={end}")
    by={(r["source"],r["at"]):r for r in data}
    cpu=by["host",start]["detail"]
    assert cpu["peak"]==96 and cpu["gauges"]["memory"][3]==96
    assert by["boundary",start]["value"]==7 and ("boundary",end) not in by
    assert by["boundary",start-step]["detail"]["peak"]==43
    sparse=by["sparse",end-step]["detail"]
    assert abs(sparse["coverage"]-3600/step)<1e-8 and sparse["peak"]==12
    assert sparse["intervals"]==[[end-3600,end]]
    legacy=by["legacy",start]["detail"]
    assert legacy["legacy"] and legacy.get("loss") is None
    probe=by["probe",start]
    if step==43200:
        assert probe["value"]==10 and abs(probe["detail"]["loss"]-33/34)<1e-8
        assert probe["detail"]["outages"]==[[start,end-3600]]
    else:
        assert probe["value"] is None and probe["detail"]["loss"]==1
    print("PASS window",step,"generation, boundaries, legacy, coverage",sparse["coverage"])
