"""Offline tablet interaction checks. The device and car are never contacted."""

def install_tracker(page):
    # Observe the production map worker inputs, with no debug interface in the APK.
    page.add_init_script("""window.views=[];
       const Engine=window.Worker;
       window.Worker=class extends Engine {
         postMessage(m,...a){
           if(m.op==='draw')views.push({...m.view});
           return super.postMessage(m,...a)
         }
       }""")

def pinch_and_layout(page, shot):
    p=page
    cdp=p.context.new_cdp_session(p)
    def touch(kind,*pts):
        cdp.send('Input.dispatchTouchEvent',dict(type='touch'+kind,touchPoints=[
            dict(x=x,y=y,id=id) for id,x,y in pts]))
    def check_screen():
        overflow=p.evaluate("""()=>[...document.querySelectorAll('#nx-drawer, #nx-drawer *')].filter(n=>{
          const r=n.getBoundingClientRect();
          return r.width&&r.height&&(r.bottom>innerHeight+1||r.right>innerWidth+1||r.left< -1||r.top< -1||
            (n.tagName!=='INPUT'&&n.tagName!=='SELECT'&&n.scrollHeight>n.clientHeight+2&&n.clientHeight>0))
        }).map(n=>[n.id||n.className||n.outerHTML.slice(0,80),n.clientHeight,n.scrollHeight])""")
        assert not overflow,(p.viewport_size,overflow)
    p.evaluate('window.fix={x:16564,y:6973,precision:6,age:10,speed:0,stamp:100}')
    p.click('#maps-tab')
    p.wait_for_selector('.nx-ship')
    p.wait_for_function("views.length>0")
    for mode in ['three','two']:
        p.click('#nx-'+mode)
        p.wait_for_timeout(500)
        start=p.evaluate('views.at(-1)')
        assert start['three']==(mode=='three')
        touch('Start',(1,431,420))
        touch('Start',(1,431,420),(2,581,420))
        for i in range(1,7):
            touch('Move',(1,431-15*i,420),(2,581+15*i,420))
        touch('End',(2,671,420))
        touch('End')
        p.wait_for_timeout(550)
        closer=p.evaluate('views.at(-1)')
        assert 2.1<closer['scale']/start['scale']<2.3,(mode,start,closer)
        assert closer['three']==start['three'] and not closer['preview']
        assert p.is_hidden('#nx-drawer')
        # Repeated inward motion stays in perspective at the lower bound.
        touch('Start',(1,341,420))
        touch('Start',(1,341,420),(2,671,420))
        for i in range(1,7):
            touch('Move',(1,341+15*i,420),(2,671-15*i,420))
        touch('End')
        p.wait_for_timeout(550)
        restored=p.evaluate('views.at(-1)')
        assert abs(restored['scale']-start['scale'])<.01,(start,restored)
        assert abs(restored['x']-start['x'])<1 and abs(restored['y']-start['y'])<1
        assert p.is_hidden('#nx-drawer')
        touch('Start',(1,401,420),(2,651,420));touch('Move',(1,510,420),(2,540,420))
        touch('Cancel')
        p.wait_for_timeout(450)
        assert p.is_hidden('#nx-drawer')
        assert p.evaluate('views.at(-1).three')==start['three']
        p.click('#nx-orient')
        p.wait_for_selector('.nx-ship')
    print('PASS 3D and 2D pinch, midpoint recovery, cancellation, recenter and no accidental pins')
    p.click('#nx-open')
    p.click('#nx-options')
    p.select_option('#nx-from','Riverside')
    p.select_option('#nx-to','Big Bear Lake')
    for w,h in [(1524,1000),(960,600),(1108,392),(1108,727)]:
        p.set_viewport_size(dict(width=w,height=h))
        shot('options-'+str(h))
        check_screen()
    shot('route-options')
    p.click('#nx-go')
    p.wait_for_selector('#nx-drawer',state='hidden')
    p.click('#nx-trip')
    if p.is_hidden('#nx-advanced'):p.click('#nx-options')
    assert p.is_visible('#nx-end')
    for w,h in [(960,600),(1108,392),(1108,727)]:
        p.set_viewport_size(dict(width=w,height=h))
        check_screen()
    shot('route-active')
    p.click('#nx-back')
    assert p.is_visible('#nx-world') and p.is_hidden('#nx-drawer')
    p.click('#nx-open')
    p.click('#nx-close')
    assert p.is_visible('#p-bridge') and p.is_hidden('#flight-nav')
    print('PASS route options, active controls, both exits, full tablet and keyboard viewport without scrolling')
