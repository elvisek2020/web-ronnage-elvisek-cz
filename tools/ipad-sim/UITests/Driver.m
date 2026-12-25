// The hand on the glass (docs/touch-tools.md): takes commands from hub.mjs and plays them in the simulator. XCUITest
// itself knows one finger on one element; several fingers with their own times go through XCTest's event record, which
// has no public header, so its few methods are declared here. A new Xcode may rename them: then only this file changes.
#import <XCTest/XCTest.h>

@interface XCPointerEventPath : NSObject
- (instancetype)initForTouchAtPoint:(CGPoint)point offset:(double)offset;
- (void)moveToPoint:(CGPoint)point atOffset:(double)offset;
- (void)liftUpAtOffset:(double)offset;
@end

@interface XCSynthesizedEventRecord : NSObject
- (instancetype)initWithName:(NSString *)name interfaceOrientation:(NSInteger)orientation;
- (void)addPointerEventPath:(XCPointerEventPath *)path;
- (BOOL)synthesizeWithError:(NSError **)error;
@end

@interface Driver : XCTestCase
@end

@implementation Driver

/** Waits without stopping the run loop: XCTest answers through it. */
static void idle(double seconds) {
  [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

- (NSData *)hub:(NSString *)path body:(NSString *)body {
  NSString *base = NSProcessInfo.processInfo.environment[@"HUB"];
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:[NSURL URLWithString:[base stringByAppendingString:path]]];
  request.timeoutInterval = 20;
  if (body) {
    request.HTTPMethod = @"POST";
    request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
  }
  __block NSData *answer = nil;
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  [[NSURLSession.sharedSession
      dataTaskWithRequest:request
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
          if (((NSHTTPURLResponse *)response).statusCode == 200) answer = data;
          dispatch_semaphore_signal(done);
        }] resume];
  while (dispatch_semaphore_wait(done, DISPATCH_TIME_NOW)) idle(0.005);
  return answer;
}

- (XCUIApplication *)app:(NSDictionary *)command {
  return [[XCUIApplication alloc]
      initWithBundleIdentifier:command[@"app"] ?: @"com.apple.mobilesafari"];
}

/** An element of the system by its label, its identifier or a predicate. */
- (XCUIElement *)element:(NSDictionary *)command {
  NSPredicate *wanted =
      command[@"where"]
          ? [NSPredicate predicateWithFormat:command[@"where"]]
          : [NSPredicate predicateWithFormat:@"label == %@ OR identifier == %@", command[@"label"],
                                             command[@"label"]];
  XCUIElement *element = [[[[self app:command] descendantsMatchingType:XCUIElementTypeAny]
      matchingPredicate:wanted] elementBoundByIndex:0];
  return [element waitForExistenceWithTimeout:5] ? element : nil;
}

/** `ways`: per finger [[seconds, x, y], …] in points of the upright screen; the last entry lifts it. */
- (NSString *)fingers:(NSArray *)ways {
  XCSynthesizedEventRecord *record = [[NSClassFromString(@"XCSynthesizedEventRecord") alloc]
              initWithName:@"fingers"
      interfaceOrientation:1];
  for (NSArray *way in ways) {
    XCPointerEventPath *path = nil;
    double at = 0;
    for (NSArray *step in way) {
      CGPoint point = CGPointMake([step[1] doubleValue], [step[2] doubleValue]);
      at = [step[0] doubleValue];
      if (path)
        [path moveToPoint:point atOffset:at];
      else
        path = [[NSClassFromString(@"XCPointerEventPath") alloc] initForTouchAtPoint:point
                                                                             offset:at];
    }
    [path liftUpAtOffset:at];
    [record addPointerEventPath:path];
  }
  NSError *error = nil;
  return [record synthesizeWithError:&error] ? @"ok" : error.description;
}

- (NSString *)play:(NSDictionary *)command {
  NSString *op = command[@"op"];
  if ([op isEqual:@"ready"]) return @"ok";
  if ([op isEqual:@"fingers"]) return [self fingers:command[@"ways"]];
  if ([op isEqual:@"turn"]) {
    XCUIDevice.sharedDevice.orientation = [command[@"to"] integerValue];
    return @"ok";
  }
  if ([op isEqual:@"home"]) {
    [XCUIDevice.sharedDevice pressButton:XCUIDeviceButtonHome];
    return @"ok";
  }
  if ([op isEqual:@"activate"]) {
    [[self app:command] activate];
    return @"ok";
  }
  if ([op isEqual:@"type"]) {
    [[self app:command] typeText:command[@"text"]];
    return @"ok";
  }
  if ([op isEqual:@"tap"]) {
    XCUIElement *element = [self element:command];
    if (!element) return @"none";
    [[element coordinateWithNormalizedOffset:CGVectorMake(0.5, 0.5)] tap];
    return @"ok";
  }
  if ([op isEqual:@"tree"]) return [self app:command].debugDescription;
  return [@"unknown op " stringByAppendingString:op ?: @"-"];
}

- (void)testDrive {
  self.continueAfterFailure = YES;
  for (;;) {
    @autoreleasepool {
      NSData *data = [self hub:@"/command" body:nil];
      NSDictionary *command =
          data.length ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
      if (!command) {
        idle(0.05);
        continue;
      }
      NSString *answer = @"ok";
      BOOL quit = [command[@"op"] isEqual:@"quit"];
      @try {
        if (!quit) answer = [self play:command];
      } @catch (NSException *problem) {
        answer = [@"failed " stringByAppendingString:problem.description];
      }
      [self hub:[@"/answer?id=" stringByAppendingString:command[@"id"]] body:answer ?: @"nil"];
      if (quit) return;
    }
  }
}
@end
