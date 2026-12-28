package org.rd01.copilot;
public class RenderWindowTest {
    public static void main(String[] args){
        RenderWindow win=new RenderWindow();
        win.posted(0,1,10);win.posted(64,2,20);
        assert win.render(0,5000000L)==null;
        String result=null;
        for(int i=0;i<100;i++){
            long at=(i+1)*50000000L+(i>=50?300000000L:0);
            win.posted(i,at,i);
            result=win.render(i,at+10000000L);
            assert win.render(i,at+10000000L)==null;
        }
        assert result.equals("renders=100 p50Ms=59 p95Ms=104 peakMs=109 gapMs=350 gapsOver200=1"):result;
        System.out.println("PASS delayed render match, wrap, duplicate, percentiles, gaps");
    }
}
