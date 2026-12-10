'use strict';

const expect = require('chai').expect;
const mockuire = require('mockuire')(module);
const superagentMock = require('../support/superagent_mock');
const sinon = require('sinon');
const http = require('http');
const realHttpClient = require('../../lib/utils/http_client');
const errors = require('../../lib/errors');

describe('utils/http_client', function () {
  describe('when globalTrackingId is included', function () {
    examples('post', { data: '1234' }, '12345678');
    examples('patch', { data: '1234' }, '12345678');
    examples('put', { data: '1234' }, '12345678');
    examples('del', { data: '1234' }, '12345678');
    examples('get', null, '12345678');
  });

  describe('when globalTrackingId is not included', function () {
    examples('post', { data: '1234' });
    examples('patch', { data: '1234' });
    examples('put', { data: '1234' });
    examples('del', { data: '1234' });
    examples('get', null);
  });

  describe('when talking to a local server', function () {
    let server;
    let baseUrl;
    let finalRequests;
    const credentials = { getAuthHeader() { return 'Bearer TOKEN'; } };

    beforeEach(function (done) {
      finalRequests = [];

      server = http.createServer(function (req, res) {
        const redirect = /^\/redirect-(\d{3})$/.exec(req.url);

        if (req.url === '/forbidden') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'denied', error_code: 'some_code' }));
          return;
        }

        if (redirect) {
          res.writeHead(parseInt(redirect[1], 10), { Location: '/final' });
          res.end();
          return;
        }

        finalRequests.push({ method: req.method, url: req.url });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ some_value: 'reached-final' }));
      });

      server.listen(0, '127.0.0.1', function () {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        done();
      });
    });

    afterEach(function (done) {
      server.close(done);
    });

    it('builds a GuardianError from a 4xx response', function (done) {
      realHttpClient(baseUrl).post('/forbidden', credentials, { data: '1234' }, function (err) {
        expect(err).to.be.an.instanceof(errors.GuardianError);
        expect(err.statusCode).to.equal(403);
        expect(err.message).to.equal('denied');
        expect(err.errorCode).to.equal('some_code');
        done();
      });
    });

    it('returns the complete response when requested', function (done) {
      realHttpClient(baseUrl).post('/final', credentials, null, { completeResponse: true },
        function (err, response) {
          expect(err).not.to.exist;
          expect(response.statusCode).to.equal(200);
          expect(response.body).to.eql({ some_value: 'reached-final' });
          expect(response.headers['content-type']).to.match(/application\/json/);
          done();
        });
    });

    [301, 302, 303, 307, 308].forEach(function (status) {
      it(`follows a ${status} on POST and returns the final response`, function (done) {
        realHttpClient(baseUrl).post(`/redirect-${status}`, credentials, { data: '1234' },
          function (err, body) {
            if (err) {
              done(err);
              return;
            }

            expect(body).to.eql({ someValue: 'reached-final' });
            expect(finalRequests).to.have.length(1);
            expect(finalRequests[0].url).to.equal('/final');
            done();
          });
      });

      it(`follows a ${status} on GET and returns the final response`, function (done) {
        realHttpClient(baseUrl).get(`/redirect-${status}`, credentials,
          function (err, body) {
            if (err) {
              done(err);
              return;
            }

            expect(body).to.eql({ someValue: 'reached-final' });
            expect(finalRequests).to.eql([{ method: 'GET', url: '/final' }]);
            done();
          });
      });
    });
  });

  function examples(method, data, globalTrackingId) {
    describe(`#${method}`, function () {
      describe('when globalTrackingId is present', function () {
        let httpClient;
        let superagent;
        let credentials;

        const superagentMethods = {
          get: 'get',
          del: 'delete',
          put: 'put',
          patch: 'patch',
          post: 'post'
        };

        beforeEach(function () {
          superagent = superagentMock();
          credentials = {
            getAuthHeader: sinon.stub().returns('Bearer TOKEN')
          };

          const httpClientBuilder = mockuire('../../lib/utils/http_client', { superagent });

          httpClient = httpClientBuilder('https://tenant.something.com', globalTrackingId);
        });

        it('makes a request including the global tracking id', function (done) {
          const args = ['/api/a', credentials];

          if (data) {
            args.push(data);
          }

          args.push(function () {
            const superagentMethod = superagentMethods[method];

            expect(superagent[superagentMethod].calledOnce).to.be.true;
            expect(superagent[superagentMethod].getCall(0).args[0])
              .to.equal('https://tenant.something.com/api/a');

            const headers = collectRequestHeaders(superagent, superagentMethod);

            expect(headers.authorization).to.equal('Bearer TOKEN');
            expect(headers.accept).to.equal('application/json');

            if (globalTrackingId) {
              expect(headers['x-global-tracking-id']).to.equal(globalTrackingId);
            } else {
              expect(headers['x-global-tracking-id']).not.to.exist;
            }

            expect(superagent[superagentMethod].send.calledOnce).to.be.true;
            if (data) {
              expect(superagent[superagentMethod].send.getCall(0).args[0]).to.eql(data);
            }

            expect(superagent[superagentMethod].end.calledOnce).to.be.true;

            done();
          });

          httpClient[method].apply(httpClient, args);
        });
      });
    });
  }

  function collectRequestHeaders(superagent, method) {
    const calls = superagent[method].set.args;
    const headers = calls.reduce(function (result, callArgs) {
      // eslint-disable-next-line no-param-reassign
      result[callArgs[0].toString().toLowerCase()] = callArgs[1];
      return result;
    }, {});

    return headers;
  }
});

