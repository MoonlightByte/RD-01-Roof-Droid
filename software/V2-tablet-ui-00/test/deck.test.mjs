import {test} from 'node:test'
import assert from 'node:assert/strict'
import {eyeMode,portraitFrame} from '../public/deck.mjs'

test('Driving, parked, desk and sentry portraits follow current station reports',()=>{
  const mode=(value,choice,source='car')=>eyeMode({mode:{value,source},companion:{mode:choice}})
  assert.equal(mode('under_way','driving'),'drive')
  assert.equal(mode('parked','parked'),'park')
  assert.equal(mode('parked','sentry'),'sentry')
  assert.equal(mode('asleep','parked'),'sentry')
  assert.equal(mode('parked','desk'),'desk')
  assert.equal(mode('under_way','desk','default'),'desk')
  assert.equal(mode('under_way','sentry','default'),'sentry')
  assert.equal(mode('under_way','sentry','car'),'drive')
  assert.equal(eyeMode(null),'offline')
  assert.equal(eyeMode({}),'offline')
})
test('Every animation frame selects a valid close-up tile and keeps the lens visible',()=>{
  const tiles=new Set(),style={setProperty(k,v){this[k]=parseFloat(v)}}
  for(let frame=0;frame<144;frame++){
    portraitFrame({style},frame)
    const [x,y]=style.backgroundPosition.split(' ').map(parseFloat)
    assert.ok([0,25,50,75,100].includes(x)&&[0,25,50,75,100].includes(y))
    assert.ok(35<style['--x']&&style['--x']<65&&40<style['--y']&&style['--y']<43)
    tiles.add(style.backgroundPosition)
  }
  assert.equal(tiles.size,25)
})
